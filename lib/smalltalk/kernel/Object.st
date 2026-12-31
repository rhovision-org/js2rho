"The root of the class library that comes with smalltalk2rho. Behaviour follows Pharo where the two
could differ. Methods with a <rholang: ...> pragma are primitives; docs/smalltalk.md explains them."
Class { #name : 'ProtoObject', #superclass : 'nil', #category : 'Kernel' }

Class { #name : 'Object', #superclass : 'ProtoObject', #category : 'Kernel' }

Object >> == other [ <rholang: 'ret!(self == other)'> ]
Object >> ~~ other [ <rholang: 'ret!(self != other)'> ]
Object >> = other [ <rholang: 'ret!(self == other)'> ]
Object >> ~= other [ ^ (self = other) == false ]
Object >> hash [ ^ self identityHash ]
Object >> identityHash [
	<rholang: 'match self {
		(_, o) => { match o.toByteArray() { b => { match b.length() { n => {
			ret!(((b.nth(n - 1) * 256 + b.nth(n - 2)) * 256 + b.nth(n - 3)) * 64 + b.nth(n - 4)) } } } } }
		_ => { match self.toByteArray() { b => { ret!(b.length() * 256 + b.nth(b.length() - 1)) } } }
	}'>
]
Object >> yourself [ <rholang: 'ret!(self)'> ]
Object >> initialize [ <rholang: 'ret!(self)'> ]
Object >> class [
	<rholang: 'match self {
		(c, _) => { ret!((c ++ " class", c)) }
		Int => { ret!(("SmallInteger class", "SmallInteger")) }
		String => { ret!(("String class", "String")) }
		true => { ret!(("True class", "True")) }
		false => { ret!(("False class", "False")) }
		Nil => { ret!(("UndefinedObject class", "UndefinedObject")) }
		_ => { if (self > 0) { ret!(("LargePositiveInteger class", "LargePositiveInteger")) } else { ret!(("LargeNegativeInteger class", "LargeNegativeInteger")) } }
	}'>
]
Object >> species [ ^ self class ]
Object >> isNil [ <rholang: 'ret!(self == Nil)'> ]
Object >> notNil [ <rholang: 'ret!(self != Nil)'> ]
Object >> isNotNil [ <rholang: 'ret!(self != Nil)'> ]
Object >> ifNil: aBlock [ ^ self ]
Object >> ifNotNil: aBlock [ ^ aBlock cull: self ]
Object >> ifNil: nilBlock ifNotNil: aBlock [ ^ aBlock cull: self ]
Object >> ifNotNil: aBlock ifNil: nilBlock [ ^ aBlock cull: self ]
Object >> isArray [ <rholang: 'ret!(false)'> ]
Object >> isBehavior [ <rholang: 'ret!(false)'> ]
Object >> isBlock [ <rholang: 'ret!(false)'> ]
Object >> isBoolean [ <rholang: 'ret!(false)'> ]
Object >> isByteArray [ <rholang: 'ret!(false)'> ]
Object >> isCharacter [ <rholang: 'ret!(false)'> ]
Object >> isClass [ <rholang: 'ret!(false)'> ]
Object >> isClosure [ <rholang: 'ret!(false)'> ]
Object >> isCollection [ <rholang: 'ret!(false)'> ]
Object >> isDictionary [ <rholang: 'ret!(false)'> ]
Object >> isException [ <rholang: 'ret!(false)'> ]
Object >> isFloat [ <rholang: 'ret!(false)'> ]
Object >> isFraction [ <rholang: 'ret!(false)'> ]
Object >> isInteger [ <rholang: 'ret!(false)'> ]
Object >> isInterval [ <rholang: 'ret!(false)'> ]
Object >> isLiteral [ <rholang: 'ret!(false)'> ]
Object >> isNumber [ <rholang: 'ret!(false)'> ]
Object >> isSelfEvaluating [ ^ self isLiteral ]
Object >> isPoint [ <rholang: 'ret!(false)'> ]
Object >> isScaledDecimal [ <rholang: 'ret!(false)'> ]
Object >> isSequenceable [ <rholang: 'ret!(false)'> ]
Object >> isStream [ <rholang: 'ret!(false)'> ]
Object >> isString [ <rholang: 'ret!(false)'> ]
Object >> isSymbol [ <rholang: 'ret!(false)'> ]
Object >> isMessageSend [ <rholang: 'ret!(false)'> ]
Object >> isKindOf: aClass [ | c |
	c := self class.
	[ c isNil ] whileFalse: [ c == aClass ifTrue: [ ^ true ]. c := c superclass ].
	^ false
]
Object >> isMemberOf: aClass [ ^ self class == aClass ]
Object >> respondsTo: aSelector [ ^ self class canUnderstand: aSelector ]
Object >> -> anObject [ ^ Association key: self value: anObject ]
Object >> value [ <rholang: 'ret!(self)'> ]
Object >> in: aBlock [ ^ aBlock value: self ]
Object >> also: aBlock [ aBlock value: self ]
Object >> caseOf: anArray [ ^ self caseOf: anArray otherwise: [ self error: 'case not found' ] ]
Object >> caseOf: anArray otherwise: aBlock [
	anArray do: [ :a | a key value = self ifTrue: [ ^ a value value ] ].
	^ aBlock value
]

Object >> copy [ ^ self shallowCopy postCopy; yourself ]
Object >> postCopy [ <rholang: 'ret!(self)'> ]
Object >> shallowCopy [
	<rholang: 'match self { (c, o) => { match c {
		"Symbol" => { ret!(self) } "Character" => { ret!(self) } "Float" => { ret!(self) } "Fraction" => { ret!(self) }
		"ScaledDecimal" => { ret!(self) } "BlockClosure" => { ret!(self) }
		_ => { for (@iv, @el <<- $state(o)) { new n in { $state(*n)!(iv, el) | ret!((c, *n)) } } }
	} } _ => { ret!(self) } }'>
]
Object >> deepCopy [ ^ self veryDeepCopy ]
Object >> veryDeepCopy [
	| copy |
	copy := self shallowCopy.
	copy == self ifTrue: [ ^ self ].
	1 to: self class instSize do: [ :i | copy instVarAt: i put: (self instVarAt: i) veryDeepCopy ].
	^ copy veryDeepCopyElements; yourself
]
Object >> veryDeepCopyElements [ ]

Object >> instVarAt: anInteger [
	<rholang: 'match self { (_, o) => { for (@iv, _ <<- $state(o)) { ret!(iv.nth(anInteger - 1)) } } }'>
]
Object >> instVarAt: anInteger put: anObject [
	<rholang: 'match self { (_, o) => { for (@iv, @el <- $state(o)) {
		$state(o)!(iv.slice(0, anInteger - 1) ++ [anObject] ++ iv.slice(anInteger, iv.length()), el) | ret!(anObject) } } }'>
]
Object >> instVarNamed: aString [ ^ self instVarAt: (self class allInstVarNames indexOf: aString asString) ]
Object >> instVarNamed: aString put: anObject [ ^ self instVarAt: (self class allInstVarNames indexOf: aString asString) put: anObject ]
Object >> readSlotNamed: aString [ ^ self instVarNamed: aString ]
Object >> writeSlotNamed: aString value: anObject [ ^ self instVarNamed: aString put: anObject ]

Object >> perform: aSelector [
	<rholang: 'new t in { $rt("text")!(aSelector, *t) | for (@s <- t) { $rt("perform")!(self, s, [], ctx, *ret) } }'>
]
Object >> perform: aSelector with: a [
	<rholang: 'new t in { $rt("text")!(aSelector, *t) | for (@s <- t) { $rt("perform")!(self, s, [a], ctx, *ret) } }'>
]
Object >> perform: aSelector with: a with: b [
	<rholang: 'new t in { $rt("text")!(aSelector, *t) | for (@s <- t) { $rt("perform")!(self, s, [a, b], ctx, *ret) } }'>
]
Object >> perform: aSelector with: a with: b with: c [
	<rholang: 'new t in { $rt("text")!(aSelector, *t) | for (@s <- t) { $rt("perform")!(self, s, [a, b, c], ctx, *ret) } }'>
]
Object >> perform: aSelector withArguments: anArray [ ^ self perform: aSelector rawArguments: anArray rawList ]
Object >> perform: aSelector rawArguments: aList [
	<rholang: 'new t in { $rt("text")!(aSelector, *t) | for (@s <- t) { $rt("perform")!(self, s, aList, ctx, *ret) } }'>
]
Object >> perform: aSelector withEnoughArguments: anArray [
	^ self perform: aSelector withArguments: (anArray first: aSelector numArgs)
]

Object >> error: aString [ ^ Error new signal: aString ]
Object >> doesNotUnderstand: aMessage [
	^ MessageNotUnderstood new message: aMessage; receiver: self; signal
]
Object >> mustBeBoolean [ ^ NonBooleanReceiver new object: self; signal: 'proceed for truth.' ]
Object >> mustBeInteger [ ^ self error: 'the bounds of an inlined to:do: loop must be integers' ]
Object >> cannotReturn: aValue [ ^ BlockCannotReturn new result: aValue; signal: 'the method this block returns from has already returned' ]
Object >> shouldNotImplement [ ^ ShouldNotImplement new signal: 'This message is not appropriate for this object' ]
Object >> subclassResponsibility [ ^ SubclassResponsibility new signal: self class name , ' should have implemented this method' ]
Object >> shouldBeImplemented [ ^ self error: 'This message should be implemented' ]
Object >> explicitRequirement [ ^ self error: 'Explicitly required method' ]
Object >> notYetImplemented [ ^ self error: 'Not yet implemented' ]
Object >> halt [ ^ Halt signal ]
Object >> halt: aString [ ^ Halt signal: aString ]
Object >> assert: aBooleanOrBlock [ aBooleanOrBlock value ifFalse: [ AssertionFailure signal: 'Assertion failed' ] ]
BlockClosure >> assert [ self assert: self ]
Object >> assert: aBooleanOrBlock description: aStringOrBlock [
	aBooleanOrBlock value ifFalse: [ AssertionFailure signal: aStringOrBlock value ]
]
Object >> deprecated: aString [ ]
Object >> deprecated: aString on: date in: version [ ]
Object >> deprecated: aString transformWith: rule [ ]
Object >> deprecated: aString on: date in: version transformWith: rule [ ]
Object >> flag: aSymbol [ ]
Object >> errorSubscriptBounds: index [ ^ SubscriptOutOfBounds new subscript: index; signalerObject: self; signal ]
Object >> errorNonIntegerIndex [ ^ self error: 'only integers should be used as indices' ]
Object >> errorImproperStore [ ^ self error: 'Improper store into indexable object' ]

Object >> printString [ | s | s := WriteStream on: ''. self printOn: s. ^ s contents ]
Object >> printStringLimitedTo: anInteger [ | s | s := self printString. ^ s size > anInteger ifTrue: [ (s first: anInteger) , '...etc...' ] ifFalse: [ s ] ]
Object >> printOn: aStream [ | title |
	title := self class name.
	aStream nextPutAll: (title first isVowel ifTrue: [ 'an ' ] ifFalse: [ 'a ' ]); nextPutAll: title
]
Object >> displayString [ ^ self printString ]
Object >> displayStringOn: aStream [ aStream nextPutAll: self displayString ]
Object >> storeOn: aStream [ self printOn: aStream ]
Object >> storeString [ | s | s := WriteStream on: ''. self storeOn: s. ^ s contents ]
Object >> asString [ ^ self printString ]
Object >> asOrderedCollection [ ^ OrderedCollection with: self ]
Object >> adaptToNumber: aNumber andSend: aSymbol [ ^ self error: 'cannot do arithmetic with ' , self printString ]
Object >> size [ ^ self basicSize ]
Object >> basicSize [
	<rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { match el { Nil => { ret!(0) } [..._] => { ret!(el.length()) } String => { ret!(el.length()) } _ => { ret!(0) } } } } _ => { ret!(0) } }'>
]
Object >> at: index [ ^ self basicAt: index ]
Object >> at: index put: value [ ^ self basicAt: index put: value ]
Object >> basicAt: index [
	<rholang: 'match (self, index) { ((_, o), Int) => { for (_, @el <<- $state(o)) { match el {
		[..._] => { if (index > 0 and index <= el.length()) { ret!(el.nth(index - 1)) } else { $send("errorSubscriptBounds:")!(self, index, ctx, *ret) } }
		String => { if (index > 0 and index <= el.length()) { ret!(("Character", el.slice(index - 1, index))) } else { $send("errorSubscriptBounds:")!(self, index, ctx, *ret) } }
		_ => { $send("errorSubscriptBounds:")!(self, index, ctx, *ret) }
	} } } _ => { $fail } }'>
	^ index isInteger ifTrue: [ self errorSubscriptBounds: index ] ifFalse: [ self errorNonIntegerIndex ]
]
Object >> basicAt: index put: value [
	<rholang: 'match (self, index) { ((_, o), Int) => { for (@iv, @el <- $state(o)) { match (el, value) {
		([..._], _) => {
			if (index > 0 and index <= el.length()) { $state(o)!(iv, el.slice(0, index - 1) ++ [value] ++ el.slice(index, el.length())) | ret!(value) }
			else { $state(o)!(iv, el) | $send("errorSubscriptBounds:")!(self, index, ctx, *ret) }
		}
		(String, ("Character", c)) => {
			if (index > 0 and index <= el.length()) { $state(o)!(iv, el.slice(0, index - 1) ++ c ++ el.slice(index, el.length())) | ret!(value) }
			else { $state(o)!(iv, el) | $send("errorSubscriptBounds:")!(self, index, ctx, *ret) }
		}
		_ => { $state(o)!(iv, el) | $send("errorImproperStore")!(self, ctx, *ret) }
	} } } _ => { $fail } }'>
	^ index isInteger ifTrue: [ self errorSubscriptBounds: index ] ifFalse: [ self errorNonIntegerIndex ]
]

Class { #name : 'UndefinedObject', #superclass : 'Object', #category : 'Kernel' }
UndefinedObject >> isNil [ <rholang: 'ret!(true)'> ]
UndefinedObject >> notNil [ <rholang: 'ret!(false)'> ]
UndefinedObject >> isNotNil [ <rholang: 'ret!(false)'> ]
UndefinedObject >> ifNil: aBlock [ ^ aBlock value ]
UndefinedObject >> ifNotNil: aBlock [ ^ nil ]
UndefinedObject >> ifNil: nilBlock ifNotNil: aBlock [ ^ nilBlock value ]
UndefinedObject >> ifNotNil: aBlock ifNil: nilBlock [ ^ nilBlock value ]
UndefinedObject >> isEmptyOrNil [ ^ true ]
UndefinedObject >> isLiteral [ ^ true ]
UndefinedObject >> printOn: aStream [ aStream nextPutAll: 'nil' ]
UndefinedObject >> hash [ ^ 0 ]

Class { #name : 'Boolean', #superclass : 'Object', #category : 'Kernel' }
Boolean class >> new [ ^ self error: 'You may not create any more Booleans' ]
Boolean >> isBoolean [ <rholang: 'ret!(true)'> ]
Boolean >> isLiteral [ <rholang: 'ret!(true)'> ]
Boolean >> not [ <rholang: 'ret!(not self)'> ]
Boolean >> & other [ ^ self ifTrue: [ other value ] ifFalse: [ false ] ]
Boolean >> | other [ ^ self ifTrue: [ true ] ifFalse: [ other value ] ]
Boolean >> and: aBlock [ ^ self ifTrue: [ aBlock value ] ifFalse: [ false ] ]
Boolean >> or: aBlock [ ^ self ifTrue: [ true ] ifFalse: [ aBlock value ] ]
Boolean >> and: a and: b [ ^ self and: [ a value and: [ b value ] ] ]
Boolean >> or: a or: b [ ^ self or: [ a value or: [ b value ] ] ]
Boolean >> xor: other [ ^ self ~~ other value ]
Boolean >> ==> aBlock [ ^ self not or: [ aBlock value ] ]
Boolean >> ifTrue: a [ ^ self ifTrue: [ a value ] ifFalse: [ nil ] ]
Boolean >> ifFalse: a [ ^ self ifTrue: [ nil ] ifFalse: [ a value ] ]
Boolean >> ifTrue: a ifFalse: b [ ^ self ifTrue: [ a value ] ifFalse: [ b value ] ]
Boolean >> ifFalse: a ifTrue: b [ ^ self ifTrue: [ b value ] ifFalse: [ a value ] ]
Boolean >> printOn: aStream [ aStream nextPutAll: (self ifTrue: [ 'true' ] ifFalse: [ 'false' ]) ]
Boolean >> asBit [ ^ self ifTrue: [ 1 ] ifFalse: [ 0 ] ]
Boolean >> hash [ ^ self ifTrue: [ 2 ] ifFalse: [ 1 ] ]
Class { #name : 'True', #superclass : 'Boolean', #category : 'Kernel' }
Class { #name : 'False', #superclass : 'Boolean', #category : 'Kernel' }

Class { #name : 'BlockClosure', #superclass : 'Object', #category : 'Kernel' }
BlockClosure >> isBlock [ <rholang: 'ret!(true)'> ]
BlockClosure >> isClosure [ <rholang: 'ret!(true)'> ]
BlockClosure >> numArgs [ <rholang: 'match self { (_, (_, n, _)) => { ret!(n) } }'> ]
BlockClosure >> argumentCount [ <rholang: 'match self { (_, (_, n, _)) => { ret!(n) } }'> ]
BlockClosure >> value [
	<rholang: 'match self { (_, (id, 0, caps)) => { @(*st, "b", id)!(caps, ctx, *ret) } _ => { $send("numArgsError:")!(self, 0, ctx, *ret) } }'>
]
BlockClosure >> value: a [
	<rholang: 'match self { (_, (id, 1, caps)) => { @(*st, "b", id)!(caps, a, ctx, *ret) } _ => { $send("numArgsError:")!(self, 1, ctx, *ret) } }'>
]
BlockClosure >> value: a value: b [
	<rholang: 'match self { (_, (id, 2, caps)) => { @(*st, "b", id)!(caps, a, b, ctx, *ret) } _ => { $send("numArgsError:")!(self, 2, ctx, *ret) } }'>
]
BlockClosure >> value: a value: b value: c [
	<rholang: 'match self { (_, (id, 3, caps)) => { @(*st, "b", id)!(caps, a, b, c, ctx, *ret) } _ => { $send("numArgsError:")!(self, 3, ctx, *ret) } }'>
]
BlockClosure >> value: a value: b value: c value: d [
	<rholang: 'match self { (_, (id, 4, caps)) => { @(*st, "b", id)!(caps, a, b, c, d, ctx, *ret) } _ => { $send("numArgsError:")!(self, 4, ctx, *ret) } }'>
]
BlockClosure >> cull: a [
	<rholang: 'match self { (_, (id, 0, caps)) => { @(*st, "b", id)!(caps, ctx, *ret) } (_, (id, 1, caps)) => { @(*st, "b", id)!(caps, a, ctx, *ret) } _ => { $send("numArgsError:")!(self, 1, ctx, *ret) } }'>
]
BlockClosure >> cull: a cull: b [ ^ self numArgs < 2 ifTrue: [ self cull: a ] ifFalse: [ self value: a value: b ] ]
BlockClosure >> cull: a cull: b cull: c [ ^ self numArgs < 3 ifTrue: [ self cull: a cull: b ] ifFalse: [ self value: a value: b value: c ] ]
BlockClosure >> valueWithArguments: anArray [ ^ self valueWithRaw: anArray rawList ]
BlockClosure >> valueWithRaw: aList [ <rholang: '$rt("valueWith")!(self, aList, ctx, *ret)'> ]
BlockClosure >> valueWithPossibleArgs: anArray [
	^ self valueWithArguments: (anArray first: (self numArgs min: anArray size))
]
BlockClosure >> valueWithEnoughArguments: anArray [ | args |
	args := Array new: self numArgs.
	1 to: (args size min: anArray size) do: [ :i | args at: i put: (anArray at: i) ].
	^ self valueWithArguments: args
]
BlockClosure >> numArgsError: given [
	^ ArgumentsCountMismatch new signal: 'This block accepts ' , self numArgs printString , ' argument' , (self numArgs = 1 ifTrue: [ '' ] ifFalse: [ 's' ])
		, ', but was called with ' , given printString , ' argument' , (given = 1 ifTrue: [ '' ] ifFalse: [ 's' ]) , '.'
]
BlockClosure >> whileTrue: aBlock [ [ self value ] whileTrue: [ aBlock value ] ]
BlockClosure >> whileFalse: aBlock [ [ self value ] whileFalse: [ aBlock value ] ]
BlockClosure >> whileTrue [ [ self value ] whileTrue ]
BlockClosure >> whileFalse [ [ self value ] whileFalse ]
BlockClosure >> whileNil: aBlock [ [ self value isNil ] whileTrue: [ aBlock value ] ]
BlockClosure >> whileNotNil: aBlock [ | v | [ (v := self value) notNil ] whileTrue: [ aBlock cull: v ] ]
BlockClosure >> doWhileTrue: conditionBlock [ | r | [ r := self value. conditionBlock value ] whileTrue. ^ r ]
BlockClosure >> repeat [ [ self value ] repeat ]
BlockClosure >> on: exceptionClass do: handlerBlock [ <rholang: '$rt("onDo")!(self, exceptionClass, handlerBlock, ctx, *ret)'> ]
BlockClosure >> on: c1 do: h1 on: c2 do: h2 [ ^ [ self on: c1 do: h1 ] on: c2 do: h2 ]
BlockClosure >> ifError: errorBlock [ ^ self on: Error do: [ :e | errorBlock cull: e ] ]
BlockClosure >> onErrorDo: errorBlock [ ^ self on: Error do: errorBlock ]
BlockClosure >> ensure: aBlock [
	<rholang: 'new f, r, q in {
		@(*st, "f", *f)!("ensure", aBlock, ctx) | match ctx { (d, _) => { $send("value")!(self, (d + 1, *f), *r) } } |
		for (@v <- r) { $rt("runEnsure")!(aBlock, ctx, *q) | for (_ <- q) { ret!(v) } }
	}'>
]
BlockClosure >> ifCurtailed: aBlock [
	<rholang: 'new f in { @(*st, "f", *f)!("curtailed", aBlock, ctx) | match ctx { (d, _) => { $send("value")!(self, (d + 1, *f), *ret) } } }'>
]
BlockClosure >> timeToRun [ self value. ^ Duration seconds: 0 ]
BlockClosure >> durationToRun [ ^ self timeToRun ]
BlockClosure >> bench [ ^ self value ]
BlockClosure >> printOn: aStream [ aStream nextPutAll: '[ a block ]' ]
BlockClosure >> valueWithExit [ self value: [ ^ nil ] ]
BlockClosure >> asBlock [ ^ self ]

Class { #name : 'Message', #superclass : 'Object', #instVars : [ 'selector', 'arguments' ], #category : 'Kernel' }
Message class >> selector: aSymbol arguments: anArray [ ^ self new selector: aSymbol arguments: anArray ]
Message class >> selector: aSymbol [ ^ self new selector: aSymbol arguments: #() ]
Message >> selector: aSymbol arguments: anArray [ selector := aSymbol. arguments := anArray ]
Message >> selector [ ^ selector ]
Message >> arguments [ ^ arguments ]
Message >> argument [ ^ arguments first ]
Message >> numArgs [ ^ arguments size ]
Message >> sendTo: aReceiver [ ^ aReceiver perform: selector withArguments: arguments ]
Message >> printOn: aStream [ aStream nextPutAll: selector. arguments do: [ :a | aStream space; print: a ] ]

Class { #name : 'MessageSend', #superclass : 'Object', #instVars : [ 'receiver', 'selector', 'arguments' ], #category : 'Kernel' }
MessageSend class >> receiver: r selector: s [ ^ self new receiver: r; selector: s; arguments: #() ]
MessageSend class >> receiver: r selector: s arguments: a [ ^ self new receiver: r; selector: s; arguments: a ]
MessageSend class >> receiver: r selector: s argument: a [ ^ self new receiver: r; selector: s; arguments: { a } ]
MessageSend >> receiver [ ^ receiver ]
MessageSend >> receiver: r [ receiver := r ]
MessageSend >> selector [ ^ selector ]
MessageSend >> selector: s [ selector := s ]
MessageSend >> arguments [ ^ arguments ]
MessageSend >> arguments: a [ arguments := a ]
MessageSend >> numArgs [ ^ selector numArgs ]
MessageSend >> value [ ^ receiver perform: selector withArguments: arguments ]
MessageSend >> value: a [ ^ receiver perform: selector with: a ]
MessageSend >> cull: a [ ^ selector numArgs = 0 ifTrue: [ receiver perform: selector ] ifFalse: [ receiver perform: selector with: a ] ]
MessageSend >> value: a value: b [ ^ receiver perform: selector with: a with: b ]
MessageSend >> valueWithArguments: anArray [ ^ receiver perform: selector withArguments: anArray ]
MessageSend >> isMessageSend [ ^ true ]
MessageSend >> = other [ ^ self class == other class and: [ receiver == other receiver and: [ selector = other selector and: [ arguments = other arguments ] ] ] ]
MessageSend >> hash [ ^ receiver hash bitXor: selector hash ]

Class { #name : 'Behavior', #superclass : 'Object', #category : 'Kernel-Classes' }
Behavior >> new [ <rholang: 'new r in { $send("basicNew")!(self, ctx, *r) | for (@o <- r) { $send("initialize")!(o, ctx, *r) | for (_ <- r) { ret!(o) } } }'> ]
Behavior >> new: anInteger [ ^ (self basicNew: anInteger) initialize; yourself ]
Behavior >> basicNew [ <rholang: 'match self { (_, n) => { @(*st, "new", n)!(Nil, *ret) } }'> ]
Behavior >> basicNew: anInteger [ <rholang: 'match self { (_, n) => { @(*st, "new", n)!(Nil, *ret) } }'> ]
Behavior >> basicNew: anInteger withAll: x [
	<rholang: 'match self { (_, n) => { new r in { $rt("fill")!(anInteger, x, *r) | for (@xs <- r) { @(*st, "new", n)!(xs, *ret) } } } }'>
]
Behavior >> isBehavior [ <rholang: 'ret!(true)'> ]
Behavior >> isClass [ <rholang: 'ret!(true)'> ]
Behavior >> name [ <rholang: 'match self { (_, n) => { ret!(n) } }'> ]
Behavior >> asString [ ^ self name ]
Behavior >> printOn: aStream [ aStream nextPutAll: self name ]
Behavior >> displayString [ ^ self name ]
Behavior >> hash [ ^ self name hash ]
Behavior >> superclass [ <rholang: 'match self { (_, n) => { $rt("meta", n)!(0, *ret) } }'> ]
Behavior >> rawMeta: i [ <rholang: 'match self { (_, n) => { $rt("meta", n)!(i, *ret) } }'> ]
Behavior >> comment [ ^ self rawMeta: 6 ]
Behavior >> category [ ^ self rawMeta: 5 ]
Behavior >> instVarNames [ ^ Array fromRaw: (self rawMeta: 1) ]
Behavior >> instanceVariableNames [ ^ self instVarNames ]
Behavior >> allInstVarNames [ ^ Array fromRaw: (self rawMeta: 7) ]
Behavior >> instSize [ ^ self allInstVarNames size ]
Behavior >> selectors [ ^ (Array fromRaw: (self rawMeta: 2)) collect: [ :s | s asSymbol ] ]
Behavior >> allSelectors [ | set | set := Set new. self withAllSuperclassesDo: [ :c | set addAll: c selectors ]. ^ set ]
Behavior >> subclasses [ ^ Array fromRaw: (self rawMeta: 4) ]
Behavior >> allSubclasses [ | all | all := OrderedCollection new. self subclasses do: [ :c | all add: c; addAll: c allSubclasses ]. ^ all ]
Behavior >> withAllSubclasses [ ^ self allSubclasses addFirst: self; yourself ]
Behavior >> allSubclassesDo: aBlock [ self allSubclasses do: aBlock ]
Behavior >> subclassesDo: aBlock [ self subclasses do: aBlock ]
Behavior >> allSuperclasses [ | all | all := OrderedCollection new. self withAllSuperclassesDo: [ :c | c == self ifFalse: [ all add: c ] ]. ^ all ]
Behavior >> withAllSuperclasses [ ^ self allSuperclasses addFirst: self; yourself ]
Behavior >> withAllSuperclassesDo: aBlock [ | c | c := self. [ c isNil ] whileFalse: [ aBlock value: c. c := c superclass ] ]
Behavior >> includesSelector: aSymbol [ ^ (Array fromRaw: (self rawMeta: 2)) includes: aSymbol asString ]
Behavior >> canUnderstand: aSymbol [ | c |
	c := self.
	[ c isNil ] whileFalse: [ (c includesSelector: aSymbol) ifTrue: [ ^ true ]. c := c superclass ].
	^ false
]
Behavior >> respondsTo: aSymbol [ | c |
	c := self.
	[ c isNil ] whileFalse: [ ((Array fromRaw: (c rawMeta: 3)) includes: aSymbol asString) ifTrue: [ ^ true ]. c := c superclass ].
	^ Class canUnderstand: aSymbol
]
Behavior >> inheritsFrom: aClass [ | c |
	c := self superclass.
	[ c isNil ] whileFalse: [ c == aClass ifTrue: [ ^ true ]. c := c superclass ].
	^ false
]
Behavior >> includesBehavior: aClass [ ^ self == aClass or: [ self inheritsFrom: aClass ] ]
Behavior >> environment [ ^ Smalltalk globals ]
Behavior >> instanceSide [ ^ self ]
Behavior >> isVariable [ ^ false ]
Class { #name : 'ClassDescription', #superclass : 'Behavior', #category : 'Kernel-Classes' }
Class { #name : 'Class', #superclass : 'ClassDescription', #category : 'Kernel-Classes' }
Class >> initialize [ <rholang: 'ret!(self)'> ]
Class { #name : 'Metaclass', #superclass : 'ClassDescription', #category : 'Kernel-Classes' }
"The class of a class is an instance of Metaclass, whose payload is its name."
Behavior >> class [ <rholang: 'match self { (c, _) => { ret!(("Metaclass", c)) } }'> ]
Metaclass >> class [ ^ Metaclass ]

Class { #name : 'SystemDictionary', #superclass : 'Object', #category : 'Kernel' }
SystemDictionary >> globals [ ^ self ]
SystemDictionary >> at: aSymbol [ ^ self at: aSymbol ifAbsent: [ KeyNotFound new key: aSymbol; signal ] ]
SystemDictionary >> at: aSymbol ifAbsent: aBlock [ ^ (self rawAt: aSymbol asString) ifNil: [ aBlock value ] ]
SystemDictionary >> at: aSymbol ifPresent: aBlock [ ^ (self rawAt: aSymbol asString) ifNotNil: [ :v | aBlock cull: v ] ]
SystemDictionary >> at: aSymbol ifPresent: aBlock ifAbsent: absentBlock [ | v | ^ (v := self rawAt: aSymbol asString) isNil ifTrue: [ absentBlock value ] ifFalse: [ aBlock cull: v ] ]
SystemDictionary >> at: aSymbol put: anObject [ ^ self rawAt: aSymbol asString put: anObject ]
SystemDictionary >> includesKey: aSymbol [ ^ (self rawAt: aSymbol asString) notNil ]
SystemDictionary >> hasClassNamed: aSymbol [ ^ self includesKey: aSymbol ]
SystemDictionary >> classNamed: aSymbol [ ^ self rawAt: aSymbol asString ]
SystemDictionary >> rawAt: aString [ <rholang: 'for (@g <<- @(*st, "globals")) { ret!(g.get(aString)) }'> ]
SystemDictionary >> rawAt: aString put: v [ <rholang: 'for (@g <- @(*st, "globals")) { @(*st, "globals")!(g.set(aString, v)) | ret!(v) }'> ]
SystemDictionary >> garbageCollect [ ]
SystemDictionary >> vm [ ^ self ]
SystemDictionary >> processPreemptionYields [ ^ true ]
SystemDictionary >> version [ ^ 'smalltalk2rho' ]

Class { #name : 'TranscriptStream', #superclass : 'Object', #category : 'Kernel' }
TranscriptStream >> nextPutAll: aString [ ^ self print: aString asString asNativeString to: 0 ]
TranscriptStream >> print: aString to: n [ <rholang: '@(*st, "stdout")!(aString) | ret!(self)'> ]
TranscriptStream >> show: anObject [ self nextPutAll: anObject asString ]
TranscriptStream >> print: anObject [ self nextPutAll: anObject printString ]
TranscriptStream >> nextPut: aCharacter [ self nextPutAll: aCharacter asString ]
TranscriptStream >> cr [ ]
TranscriptStream >> lf [ ]
TranscriptStream >> tab [ self nextPutAll: (String with: Character tab) ]
TranscriptStream >> space [ self nextPutAll: ' ' ]
TranscriptStream >> flush [ ]
TranscriptStream >> endEntry [ ]
TranscriptStream >> clear [ ]
TranscriptStream >> open [ ]
TranscriptStream >> crShow: anObject [ self show: anObject ]
TranscriptStream >> showCr: anObject [ self show: anObject ]
TranscriptStream >> showln: anObject [ self show: anObject ]

"The world outside the program: names that are not Smalltalk objects."
Class { #name : 'Rholang', #superclass : 'Object', #category : 'Rholang' }
Rholang class >> at: aUri [ <rholang: '$rt("uri")!(aUri, ctx, *ret)'> ]
Rholang class >> export: anObject [ <rholang: '$rt("export")!(anObject, *ret)'> ]
Rholang class >> send: anArray to: aName [ ^ self sendRaw: anArray rawList to: aName ]
Rholang class >> sendRaw: xs to: aName [
	<rholang: 'new r in { $rt("exportAll")!(xs, [], *r) | for (@ys <- r) { match ys {
		[] => { @aName!() } [a] => { @aName!(a) } [a, b] => { @aName!(a, b) } [a, b, c] => { @aName!(a, b, c) } [a, b, c, d] => { @aName!(a, b, c, d) }
	} | ret!(self) } }'>
]
Rholang class >> receiveFrom: aName [ <rholang: 'new ack in { $rt("outside")!(0, ctx, aName, *ret, *ack) }'> ]
Rholang class >> newName [ <rholang: 'new n in { ret!(*n) }'> ]

"How such a name answers the few messages that are not sent on to it."
Class { #name : 'RhoObject', #superclass : 'nil', #category : 'Rholang' }
RhoObject >> == other [ <rholang: 'ret!(self == other)'> ]
RhoObject >> = other [ <rholang: 'ret!(self == other)'> ]
RhoObject >> ~= other [ <rholang: 'ret!(self != other)'> ]
RhoObject >> ~~ other [ <rholang: 'ret!(self != other)'> ]
RhoObject >> isNil [ <rholang: 'ret!(false)'> ]
RhoObject >> notNil [ <rholang: 'ret!(true)'> ]
RhoObject >> yourself [ <rholang: 'ret!(self)'> ]
RhoObject >> isString [ <rholang: 'ret!(false)'> ]
RhoObject >> isNumber [ <rholang: 'ret!(false)'> ]
RhoObject >> isInteger [ <rholang: 'ret!(false)'> ]
RhoObject >> isCollection [ <rholang: 'ret!(false)'> ]
RhoObject >> isSymbol [ <rholang: 'ret!(false)'> ]
RhoObject >> isArray [ <rholang: 'ret!(false)'> ]
RhoObject >> isBehavior [ <rholang: 'ret!(false)'> ]
RhoObject >> isBlock [ <rholang: 'ret!(false)'> ]
RhoObject >> isBoolean [ <rholang: 'ret!(false)'> ]
RhoObject >> isCharacter [ <rholang: 'ret!(false)'> ]
RhoObject >> isClass [ <rholang: 'ret!(false)'> ]
RhoObject >> isDictionary [ <rholang: 'ret!(false)'> ]
RhoObject >> isException [ <rholang: 'ret!(false)'> ]
RhoObject >> isFloat [ <rholang: 'ret!(false)'> ]
RhoObject >> isFraction [ <rholang: 'ret!(false)'> ]
RhoObject >> isInterval [ <rholang: 'ret!(false)'> ]
RhoObject >> isLiteral [ <rholang: 'ret!(false)'> ]
RhoObject >> isPoint [ <rholang: 'ret!(false)'> ]
RhoObject >> isScaledDecimal [ <rholang: 'ret!(false)'> ]
RhoObject >> isSequenceable [ <rholang: 'ret!(false)'> ]
RhoObject >> isStream [ <rholang: 'ret!(false)'> ]
RhoObject >> hash [ <rholang: 'ret!(self.toByteArray().length())'> ]
RhoObject >> class [ <rholang: 'ret!(("RhoObject class", "RhoObject"))'> ]
RhoObject >> printString [ <rholang: 'ret!("a Rholang name")'> ]
RhoObject >> printOn: aStream [ aStream nextPutAll: 'a Rholang name' ]

"Enough of the platform for code that asks for its line ending."
Class { #name : 'OSPlatform', #superclass : 'Object', #category : 'Kernel' }
OSPlatform class >> current [ ^ self new ]
OSPlatform >> lineEnding [ ^ String lf ]
OSPlatform >> isWindows [ ^ false ]
OSPlatform >> isUnix [ ^ true ]
OSPlatform >> isMacOS [ ^ false ]
OSPlatform >> name [ ^ 'rholo' ]
Object >> error [ ^ self error: 'Error!' ]
Object >> becomeForward: other [ ^ self error: 'become: is not supported' ]
Object >> become: other [ ^ self error: 'become: is not supported' ]

"Nothing is ever collected here, so nothing is finalized."
Object >> finalize [ ]
Class { #name : 'WeakRegistry', #superclass : 'Object', #category : 'Kernel' }
WeakRegistry class >> default [ ^ self ]
WeakRegistry class >> add: anObject [ ^ anObject ]
WeakRegistry class >> add: anObject executor: anExecutor [ ^ anObject ]
WeakRegistry class >> remove: anObject ifAbsent: aBlock [ ^ anObject ]
Class { #name : 'FinalizationRegistry', #superclass : 'WeakRegistry', #category : 'Kernel' }

"An identifier no other object has. It comes from the block chain, so every node computes the same one."
Class { #name : 'UUID', #superclass : 'Object', #category : 'Kernel' }
UUID >> asString [ | s | s := self hex. ^ (s first: 8) , '-' , (s copyFrom: 9 to: 12) , '-' , (s copyFrom: 13 to: 16) , '-' , (s copyFrom: 17 to: 20) , '-' , (s copyFrom: 21 to: 32) ]
UUID >> hex [ <rholang: 'match self { (_, o) => { match o.toByteArray().bytesToHex() { h => { ret!(h.slice(h.length() - 32, h.length())) } } } }'> ]
UUID >> printOn: aStream [ aStream nextPutAll: self asString ]

"The annotations of methods, such as <menu: 1>."
Class { #name : 'Pragma', #superclass : 'Object', #instVars : [ 'selector', 'arguments', 'methodSelector', 'methodClassName' ], #category : 'Kernel' }
Pragma class >> allNamed: aSymbol from: aClass to: superClass [
	^ (Array fromRaw: (self rawIn: aClass name)) collect: [ :x | self basicNew fill: x ] thenSelect: [ :p | p selector = aSymbol ]
]
Pragma class >> allNamed: aSymbol in: aClass [
	^ (self allNamed: aSymbol from: aClass to: aClass) select: [ :p | p methodClassName = aClass name ]
]
Pragma class >> rawIn: aName [ <rholang: '$rt("pragmas")!(aName, *ret)'> ]
Pragma >> fill: x [ <rholang: 'match self { (_, o) => { match x { (s, args, m, c) => { new a in { $state(*a)!([], args) |
	for (_, @el <- $state(o)) { $state(o)!([("Symbol", s), ("Array", *a), ("Symbol", m), c], el) | ret!(self) } } } } } }'> ]
Pragma >> selector [ ^ selector ]
Pragma >> arguments [ ^ arguments ]
Pragma >> argumentAt: i [ ^ arguments at: i ]
Pragma >> methodSelector [ ^ methodSelector ]
Pragma >> methodClassName [ ^ methodClassName ]
Pragma >> method [ ^ CompiledMethod basicNew selector: methodSelector ]
Class { #name : 'CompiledMethod', #superclass : 'Object', #instVars : [ 'selector' ], #category : 'Kernel' }
CompiledMethod >> selector [ ^ selector ]
CompiledMethod >> selector: aSymbol [ selector := aSymbol ]
