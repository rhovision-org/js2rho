Class { #name : 'Collection', #superclass : 'Object', #category : 'Collections-Abstract' }
Collection class >> with: a [ ^ self new add: a; yourself ]
Collection class >> with: a with: b [ ^ self new add: a; add: b; yourself ]
Collection class >> with: a with: b with: c [ ^ self new add: a; add: b; add: c; yourself ]
Collection class >> with: a with: b with: c with: d [ ^ self new add: a; add: b; add: c; add: d; yourself ]
Collection class >> with: a with: b with: c with: d with: e [ ^ self new add: a; add: b; add: c; add: d; add: e; yourself ]
Collection class >> with: a with: b with: c with: d with: e with: f [ ^ self new add: a; add: b; add: c; add: d; add: e; add: f; yourself ]
Collection class >> withAll: aCollection [ ^ (self new: aCollection size) addAll: aCollection; yourself ]
Collection class >> empty [ ^ self new ]
Collection class >> ofSize: n [ ^ self new: n ]
Collection class >> streamContents: aBlock [ | s | s := WriteStream on: self new. aBlock value: s. ^ s contents ]
Collection >> isCollection [ <rholang: 'ret!(true)'> ]
Collection >> add: anObject [ ^ self subclassResponsibility ]
Collection >> add: anObject withOccurrences: n [ n timesRepeat: [ self add: anObject ]. ^ anObject ]
Collection >> addAll: aCollection [ aCollection do: [ :e | self add: e ]. ^ aCollection ]
Collection >> addIfNotPresent: x [ (self includes: x) ifFalse: [ self add: x ]. ^ x ]
Collection >> remove: x [ ^ self remove: x ifAbsent: [ self errorNotFound: x ] ]
Collection >> removeAll: aCollection [ aCollection do: [ :e | self remove: e ]. ^ aCollection ]
Collection >> removeAllFoundIn: aCollection [ aCollection do: [ :e | self remove: e ifAbsent: [ ] ]. ^ aCollection ]
Collection >> removeAllSuchThat: aBlock [ self copy do: [ :e | (aBlock value: e) ifTrue: [ self remove: e ] ] ]
Collection >> size [ | n | n := 0. self do: [ :e | n := n + 1 ]. ^ n ]
Collection >> contents [ ^ self ]
Collection >> capacity [ ^ self size ]
Collection >> isEmpty [ ^ self size = 0 ]
Collection >> notEmpty [ ^ self isEmpty not ]
Collection >> isNotEmpty [ ^ self isEmpty not ]
Collection >> isEmptyOrNil [ ^ self isEmpty ]
Collection >> ifEmpty: aBlock [ ^ self isEmpty ifTrue: [ aBlock value ] ifFalse: [ self ] ]
Collection >> ifNotEmpty: aBlock [ ^ self isEmpty ifTrue: [ self ] ifFalse: [ aBlock cull: self ] ]
Collection >> ifEmpty: a ifNotEmpty: b [ ^ self isEmpty ifTrue: [ a value ] ifFalse: [ b cull: self ] ]
Collection >> ifNotEmpty: b ifEmpty: a [ ^ self isEmpty ifTrue: [ a value ] ifFalse: [ b cull: self ] ]
Collection >> ifEmpty: a ifNotEmptyDo: b [ ^ self ifEmpty: a ifNotEmpty: b ]
Collection >> ifNotEmptyDo: b [ ^ self ifNotEmpty: b ]
Collection >> emptyCheck [ self isEmpty ifTrue: [ self errorEmptyCollection ] ]
Collection >> errorEmptyCollection [ ^ CollectionIsEmpty signalWith: self ]
Collection >> errorNotFound: x [ ^ NotFound signalFor: x in: self ]
Collection >> errorNotKeyed [ ^ self error: 'Instances of ' , self class name , ' do not respond to keyed accessing messages.' ]
Collection >> errorSizeMismatch [ ^ SizeMismatch new signal: 'Collections sizes do not match' ]
Collection >> includes: x [ ^ self anySatisfy: [ :e | e = x ] ]
Collection >> identityIncludes: x [ ^ self anySatisfy: [ :e | e == x ] ]
Collection >> includesAll: c [ ^ c allSatisfy: [ :e | self includes: e ] ]
Collection >> includesAny: c [ ^ c anySatisfy: [ :e | self includes: e ] ]
Collection >> includesAllOf: c [ ^ self includesAll: c ]
Collection >> includesAnyOf: c [ ^ self includesAny: c ]
Collection >> occurrencesOf: x [ ^ self count: [ :e | e = x ] ]
Collection >> do: aBlock separatedBy: sepBlock [ | first |
	first := true.
	self do: [ :e | first ifTrue: [ first := false ] ifFalse: [ sepBlock value ]. aBlock value: e ]
]
Collection >> do: aBlock without: x [ self do: [ :e | e = x ifFalse: [ aBlock value: e ] ] ]
Collection >> collect: aBlock [ | c | c := self species new. self do: [ :e | c add: (aBlock value: e) ]. ^ c ]
Collection >> collect: a into: c [ self do: [ :e | c add: (a value: e) ]. ^ c ]
Collection >> collect: a as: aClass [ ^ (aClass new: self size) addAll: (self asOrderedCollection collect: a); yourself ]
Collection >> flatCollect: aBlock [ | c | c := self species new. self do: [ :e | c addAll: (aBlock value: e) ]. ^ c ]
Collection >> flatCollect: aBlock as: aClass [ | c | c := OrderedCollection new. self do: [ :e | c addAll: (aBlock value: e) ]. ^ c as: aClass ]
Collection >> flatCollectAsSet: aBlock [ | c | c := Set new. self do: [ :e | c addAll: (aBlock value: e) ]. ^ c ]
Collection >> collectAsSet: aBlock [ | c | c := Set new. self do: [ :e | c add: (aBlock value: e) ]. ^ c ]
Collection >> flattened [ | c | c := OrderedCollection new. self flattenInto: c. ^ c asArray ]
Collection >> flattenInto: c [ self do: [ :e | (e isCollection and: [ e isString not ]) ifTrue: [ e flattenInto: c ] ifFalse: [ c add: e ] ] ]
Collection >> flatten [ ^ self flattened ]
Collection >> select: aBlock [ | c | c := self copyEmpty. self do: [ :e | (aBlock value: e) ifTrue: [ c add: e ] ]. ^ c ]
Collection >> reject: aBlock [ ^ self select: [ :e | (aBlock value: e) == false ] ]
Collection >> select: s thenCollect: c [ ^ (self select: s) collect: c ]
Collection >> reject: s thenCollect: c [ ^ (self reject: s) collect: c ]
Collection >> collect: c thenSelect: s [ ^ (self collect: c) select: s ]
Collection >> collect: c thenReject: s [ ^ (self collect: c) reject: s ]
Collection >> collect: c thenDo: d [ ^ (self collect: c) do: d ]
Collection >> select: s thenDo: d [ ^ (self select: s) do: d ]
Collection >> reject: s thenDo: d [ ^ (self reject: s) do: d ]
Collection >> partition: aBlock [ ^ { self select: aBlock. self reject: aBlock } ]
Collection >> detect: aBlock [ ^ self detect: aBlock ifNone: [ self errorNotFound: aBlock ] ]
Collection >> detect: aBlock ifNone: noneBlock [ self do: [ :e | (aBlock value: e) ifTrue: [ ^ e ] ]. ^ noneBlock value ]
Collection >> detect: aBlock ifFound: found [ ^ self detect: aBlock ifFound: found ifNone: [ ] ]
Collection >> detect: aBlock ifFound: found ifNone: none [ self do: [ :e | (aBlock value: e) ifTrue: [ ^ found cull: e ] ]. ^ none value ]
Collection >> detectMax: aBlock [ | best v | self do: [ :e | | w | w := aBlock value: e. (v isNil or: [ w > v ]) ifTrue: [ best := e. v := w ] ]. ^ best ]
Collection >> detectMin: aBlock [ | best v | self do: [ :e | | w | w := aBlock value: e. (v isNil or: [ w < v ]) ifTrue: [ best := e. v := w ] ]. ^ best ]
Collection >> detectSum: aBlock [ ^ self inject: 0 into: [ :a :e | a + (aBlock value: e) ] ]
Collection >> anySatisfy: aBlock [ self do: [ :e | (aBlock value: e) ifTrue: [ ^ true ] ]. ^ false ]
Collection >> allSatisfy: aBlock [ self do: [ :e | (aBlock value: e) ifFalse: [ ^ false ] ]. ^ true ]
Collection >> noneSatisfy: aBlock [ ^ (self anySatisfy: aBlock) not ]
Collection >> contains: aBlock [ ^ self anySatisfy: aBlock ]
Collection >> count: aBlock [ | n | n := 0. self do: [ :e | (aBlock value: e) ifTrue: [ n := n + 1 ] ]. ^ n ]
Collection >> inject: start into: aBlock [ | acc | acc := start. self do: [ :e | acc := aBlock value: acc value: e ]. ^ acc ]
Collection >> fold: aBlock [ ^ self reduce: aBlock ]
Collection >> reduce: aBlock [ | acc first |
	self emptyCheck. first := true.
	self do: [ :e | first ifTrue: [ acc := e. first := false ] ifFalse: [ acc := aBlock value: acc value: e ] ].
	^ acc
]
Collection >> sum [ ^ self isEmpty ifTrue: [ 0 ] ifFalse: [ self reduce: [ :a :b | a + b ] ] ]
Collection >> sum: aBlock [ ^ self inject: 0 into: [ :a :e | a + (aBlock value: e) ] ]
Collection >> sumNumbers [ ^ self sumNumbers: [ :e | e ] ]
Collection >> sumNumbers: aBlock [ ^ self inject: 0 into: [ :a :e | a + (aBlock value: e) ] ]
Collection >> max [ ^ self reduce: [ :a :b | a max: b ] ]
Collection >> min [ ^ self reduce: [ :a :b | a min: b ] ]
Collection >> max: aBlock [ ^ self inject: (aBlock value: self anyOne) into: [ :a :e | a max: (aBlock value: e) ] ]
Collection >> min: aBlock [ ^ self inject: (aBlock value: self anyOne) into: [ :a :e | a min: (aBlock value: e) ] ]
Collection >> average [ ^ self sum / self size ]
Collection >> average: aBlock [ ^ (self sum: aBlock) / self size ]
Collection >> anyOne [ self do: [ :e | ^ e ]. ^ self errorEmptyCollection ]
Collection >> any [ ^ self anyOne ]
Collection >> any: n [ ^ self asOrderedCollection first: n ]
Collection >> take: n [ ^ self any: (n min: self size) ]
Collection >> asArray [ ^ Array fromRaw: self rawList ]
Collection >> asOrderedCollection [ ^ OrderedCollection fromRaw: self rawList ]
Collection >> asSet [ ^ Set withAll: self ]
Collection >> asIdentitySet [ ^ IdentitySet withAll: self ]
Collection >> asBag [ ^ Bag withAll: self ]
Collection >> asByteArray [ ^ ByteArray fromRaw: self rawList ]
Collection >> asCollection [ ^ self ]
Collection >> as: aClass [ ^ aClass withAll: self ]
Collection >> asSortedCollection [ ^ SortedCollection withAll: self ]
Collection >> asSortedCollection: aBlock [ ^ (SortedCollection sortBlock: aBlock) addAll: self; yourself ]
Collection >> asSortedArray [ ^ self asArray sort ]
Collection >> asString [ ^ self printString ]
Collection >> sorted [ ^ self asArray sorted ]
Collection >> sorted: aBlock [ ^ self asArray sorted: aBlock ]
Collection >> asDictionary [ | d | d := Dictionary new. self do: [ :a | d add: a ]. ^ d ]
Collection >> rawList [ | c | c := OrderedCollection new. self do: [ :e | c addLast: e ]. ^ c rawList ]
Collection >> copyEmpty [ ^ self species new ]
Collection >> copyWith: x [ ^ self copy add: x; yourself ]
Collection >> copyWithout: x [ ^ self reject: [ :e | e = x ] ]
Collection >> copyWithoutAll: c [ ^ self reject: [ :e | c includes: e ] ]
Collection >> , other [ ^ self copy addAll: other; yourself ]
Collection >> union: c [ ^ self asSet addAll: c; yourself ]
Collection >> intersection: c [ | s | s := self asSet. ^ s select: [ :e | c includes: e ] ]
Collection >> difference: c [ ^ self reject: [ :e | c includes: e ] ]
Collection >> \ c [ ^ self difference: c ]
Collection >> & c [ ^ self intersection: c ]
Collection >> | c [ ^ self union: c ]
Collection >> groupedBy: aBlock [ | d |
	d := OrderedDictionary new.
	self do: [ :e | (d at: (aBlock value: e) ifAbsentPut: [ OrderedCollection new ]) add: e ].
	^ d collect: [ :c | c as: self species ]
]
Collection >> groupBy: aBlock [ ^ self groupedBy: aBlock ]
Collection >> associationsDo: aBlock [ self do: aBlock ]
Collection >> isSequenceable [ ^ false ]
Collection >> isHealthy [ ^ true ]
Collection >> = other [ ^ self == other ]
Collection >> printOn: aStream [ aStream nextPutAll: (self class name first isVowel ifTrue: [ 'an ' ] ifFalse: [ 'a ' ]); nextPutAll: self class name. self printElementsOn: aStream ]
Collection >> printElementsOn: aStream [
	aStream nextPut: $(.
	self do: [ :e | aStream print: e ] separatedBy: [ aStream space ].
	aStream nextPut: $)
]
Collection >> printNameOn: aStream [ super printOn: aStream ]
Collection >> joinUsing: aString [ ^ aString asString join: self ]
Collection >> asStringOn: aStream delimiter: d [ self do: [ :e | aStream nextPutAll: e asString ] separatedBy: [ aStream nextPutAll: d asString ] ]
Collection >> asStringOn: aStream delimiter: d last: l [ | n i |
	n := self size. i := 0.
	self do: [ :e | i := i + 1. aStream nextPutAll: e asString. i = (n - 1) ifTrue: [ aStream nextPutAll: l asString ] ifFalse: [ i < n ifTrue: [ aStream nextPutAll: d asString ] ] ]
]
Collection >> rawSelect: xs with: aBlock [ <rholang: '$rt("select")!(xs, aBlock, true, [], ctx, *ret)'> ]
Collection >> rawCollect: xs with: aBlock [ <rholang: '$rt("collect")!(xs, aBlock, [], ctx, *ret)'> ]
Collection >> rawSort: xs with: aBlock [ <rholang: '$rt("sort")!(xs, aBlock, ctx, *ret)'> ]
Collection >> rawDo: xs with: aBlock [ <rholang: '$rt("each")!(xs, aBlock, self, ctx, *ret)'> ]
Collection >> rawSize: xs [ <rholang: 'ret!(xs.length())'> ]
Collection >> hash [ ^ self species hash ]

"The indexed part of an Array or an OrderedCollection is a Rholang list."
Class { #name : 'SequenceableCollection', #superclass : 'Collection', #category : 'Collections-Abstract' }
SequenceableCollection class >> new: n withAll: x [ ^ self fromRaw: (self rawFill: n with: x) ]
SequenceableCollection class >> rawFill: n with: x [ <rholang: '$rt("fill")!(n, x, *ret)'> ]
SequenceableCollection class >> fromRaw: aList [ <rholang: 'match self { (_, n) => { @(*st, "new", n)!(aList, *ret) } }'> ]
SequenceableCollection class >> basicNew [ <rholang: 'match self { (_, n) => { @(*st, "new", n)!([], *ret) } }'> ]
SequenceableCollection class >> streamContents: aBlock [ | s | s := WriteStream on: (self new: 0). aBlock value: s. ^ s contents ]
SequenceableCollection class >> new: n streamContents: aBlock [ ^ self streamContents: aBlock ]
SequenceableCollection >> isSequenceable [ <rholang: 'ret!(true)'> ]
SequenceableCollection >> size [ ^ self subclassResponsibility ]
SequenceableCollection >> do: aBlock [ 1 to: self size do: [ :i | aBlock value: (self at: i) ] ]
SequenceableCollection >> doWithIndex: aBlock [ 1 to: self size do: [ :i | aBlock value: (self at: i) value: i ] ]
SequenceableCollection >> withIndexDo: aBlock [ self doWithIndex: aBlock ]
SequenceableCollection >> withIndexCollect: aBlock [ ^ (1 to: self size) asArray collect: [ :i | aBlock value: (self at: i) value: i ] ]
SequenceableCollection >> collectWithIndex: aBlock [ ^ self withIndexCollect: aBlock ]
SequenceableCollection >> withIndexSelect: aBlock [ | i | i := 0. ^ self select: [ :e | i := i + 1. aBlock value: e value: i ] ]
SequenceableCollection >> keysAndValuesDo: aBlock [ 1 to: self size do: [ :i | aBlock value: i value: (self at: i) ] ]
SequenceableCollection >> reverseDo: aBlock [ self size to: 1 by: -1 do: [ :i | aBlock value: (self at: i) ] ]
SequenceableCollection >> from: a to: b do: aBlock [ a to: b do: [ :i | aBlock value: (self at: i) ] ]
SequenceableCollection >> allButFirstDo: aBlock [ 2 to: self size do: [ :i | aBlock value: (self at: i) ] ]
SequenceableCollection >> allButLastDo: aBlock [ 1 to: self size - 1 do: [ :i | aBlock value: (self at: i) ] ]
SequenceableCollection >> do: aBlock separatedBy: sep [
	1 to: self size do: [ :i | i = 1 ifFalse: [ sep value ]. aBlock value: (self at: i) ]
]
SequenceableCollection >> with: other do: aBlock [
	other size = self size ifFalse: [ ^ self errorSizeMismatch ].
	1 to: self size do: [ :i | aBlock value: (self at: i) value: (other at: i) ]
]
SequenceableCollection >> reverseWith: other do: aBlock [ self size to: 1 by: -1 do: [ :i | aBlock value: (self at: i) value: (other at: i) ] ]
SequenceableCollection >> with: other collect: aBlock [ | c |
	other size = self size ifFalse: [ ^ self errorSizeMismatch ].
	c := OrderedCollection new.
	1 to: self size do: [ :i | c addLast: (aBlock value: (self at: i) value: (other at: i)) ].
	^ c as: self species
]
SequenceableCollection >> with: other allSatisfy: aBlock [ self with: other do: [ :a :b | (aBlock value: a value: b) ifFalse: [ ^ false ] ]. ^ true ]
SequenceableCollection >> pairsDo: aBlock [ 1 to: self size // 2 do: [ :i | aBlock value: (self at: i * 2 - 1) value: (self at: i * 2) ] ]
SequenceableCollection >> pairsCollect: aBlock [ ^ (1 to: self size // 2) asArray collect: [ :i | aBlock value: (self at: i * 2 - 1) value: (self at: i * 2) ] ]
SequenceableCollection >> overlappingPairsDo: aBlock [ 1 to: self size - 1 do: [ :i | aBlock value: (self at: i) value: (self at: i + 1) ] ]
SequenceableCollection >> combinationsDo: aBlock [ ^ self error: 'combinationsDo: is not supported yet' ]
SequenceableCollection >> permutationsDo: aBlock [ self shallowCopy permutationsStartingAt: 1 do: aBlock ]
SequenceableCollection >> permutationsStartingAt: i do: aBlock [
	i > self size ifTrue: [ ^ self ].
	i = self size ifTrue: [ ^ aBlock value: self ].
	i to: self size do: [ :k | self swap: i with: k. self permutationsStartingAt: i + 1 do: aBlock. self swap: i with: k ]
]
SequenceableCollection >> collect: aBlock [ ^ self species fromRaw: (self rawCollect: self rawList with: aBlock) ]
SequenceableCollection >> select: aBlock [ ^ self species fromRaw: (self rawSelect: self rawList with: aBlock) ]
SequenceableCollection >> collect: aBlock from: a to: b [ ^ (self copyFrom: a to: b) collect: aBlock ]
SequenceableCollection >> at: i ifAbsent: aBlock [ ^ (i isInteger and: [ i between: 1 and: self size ]) ifTrue: [ self at: i ] ifFalse: [ aBlock value ] ]
SequenceableCollection >> at: i ifPresent: aBlock [ ^ (i between: 1 and: self size) ifTrue: [ aBlock cull: (self at: i) ] ifFalse: [ nil ] ]
SequenceableCollection >> atWrap: i [ ^ self at: i - 1 \\ self size + 1 ]
SequenceableCollection >> atWrap: i put: x [ ^ self at: i - 1 \\ self size + 1 put: x ]
SequenceableCollection >> atAll: indexes [ ^ self species withAll: (indexes collect: [ :i | self at: i ]) ]
SequenceableCollection >> atAllPut: x [ 1 to: self size do: [ :i | self at: i put: x ] ]
SequenceableCollection >> atAll: indexes put: x [ indexes do: [ :i | self at: i put: x ]. ^ x ]
SequenceableCollection >> first [ | n | n := self size. ^ n = 0 ifTrue: [ self errorEmptyCollection ] ifFalse: [ self at: 1 ] ]
SequenceableCollection >> second [ ^ self at: 2 ]
SequenceableCollection >> third [ ^ self at: 3 ]
SequenceableCollection >> fourth [ ^ self at: 4 ]
SequenceableCollection >> fifth [ ^ self at: 5 ]
SequenceableCollection >> sixth [ ^ self at: 6 ]
SequenceableCollection >> seventh [ ^ self at: 7 ]
SequenceableCollection >> eighth [ ^ self at: 8 ]
SequenceableCollection >> ninth [ ^ self at: 9 ]
SequenceableCollection >> last [ | n | n := self size. ^ n = 0 ifTrue: [ self errorEmptyCollection ] ifFalse: [ self at: n ] ]
SequenceableCollection >> takeFirst: n [ ^ self first: (n min: self size) ]
SequenceableCollection >> takeLast: n [ ^ self last: (n min: self size) ]
SequenceableCollection >> detectIndex: aBlock [ ^ self findFirst: aBlock ]
SequenceableCollection >> detectIndex: aBlock ifNone: none [ | i | i := self findFirst: aBlock. ^ i = 0 ifTrue: [ none value ] ifFalse: [ i ] ]
SequenceableCollection >> + other [ ^ self arithmetic: #+ with: other ]
SequenceableCollection >> - other [ ^ self arithmetic: #- with: other ]
SequenceableCollection >> * other [ ^ self arithmetic: #* with: other ]
SequenceableCollection >> / other [ ^ self arithmetic: #/ with: other ]
SequenceableCollection >> arithmetic: aSymbol with: other [
	^ (other isCollection and: [ other isSequenceable ])
		ifTrue: [ self with: other collect: [ :a :b | a perform: aSymbol with: b ] ]
		ifFalse: [ self collect: [ :a | a perform: aSymbol with: other ] ]
]
SequenceableCollection >> abs [ ^ self collect: [ :e | e abs ] ]
SequenceableCollection >> negated [ ^ self collect: [ :e | e negated ] ]
SequenceableCollection >> adaptToNumber: aNumber andSend: aSymbol [ ^ self collect: [ :e | aNumber perform: aSymbol with: e ] ]
SequenceableCollection >> asIntegerArray [ ^ IntegerArray withAll: self ]
SequenceableCollection >> anyOne [ ^ self first ]
SequenceableCollection >> first: n [ ^ self copyFrom: 1 to: n ]
SequenceableCollection >> last: n [ ^ self copyFrom: self size - n + 1 to: self size ]
SequenceableCollection >> allButFirst [ ^ self allButFirst: 1 ]
SequenceableCollection >> allButFirst: n [ ^ self copyFrom: n + 1 to: self size ]
SequenceableCollection >> allButLast [ ^ self allButLast: 1 ]
SequenceableCollection >> allButLast: n [ ^ self copyFrom: 1 to: self size - n ]
SequenceableCollection >> middle [ ^ self at: self size // 2 + 1 ]
SequenceableCollection >> includes: x [ ^ (self indexOf: x) > 0 ]
SequenceableCollection >> indexOf: x [ ^ self indexOf: x startingAt: 1 ifAbsent: [ 0 ] ]
SequenceableCollection >> indexOf: x ifAbsent: aBlock [ ^ self indexOf: x startingAt: 1 ifAbsent: aBlock ]
SequenceableCollection >> indexOf: x startingAt: start [ ^ self indexOf: x startingAt: start ifAbsent: [ 0 ] ]
SequenceableCollection >> indexOf: x startingAt: start ifAbsent: aBlock [ start to: self size do: [ :i | (self at: i) = x ifTrue: [ ^ i ] ]. ^ aBlock value ]
SequenceableCollection >> lastIndexOf: x [ self size to: 1 by: -1 do: [ :i | (self at: i) = x ifTrue: [ ^ i ] ]. ^ 0 ]
SequenceableCollection >> identityIndexOf: x [ ^ self identityIndexOf: x ifAbsent: [ 0 ] ]
SequenceableCollection >> identityIndexOf: x ifAbsent: aBlock [ 1 to: self size do: [ :i | (self at: i) == x ifTrue: [ ^ i ] ]. ^ aBlock value ]
SequenceableCollection >> findFirst: aBlock [ 1 to: self size do: [ :i | (aBlock value: (self at: i)) ifTrue: [ ^ i ] ]. ^ 0 ]
SequenceableCollection >> findLast: aBlock [ self size to: 1 by: -1 do: [ :i | (aBlock value: (self at: i)) ifTrue: [ ^ i ] ]. ^ 0 ]
SequenceableCollection >> before: x [ | i | i := self indexOf: x ifAbsent: [ ^ self errorNotFound: x ]. ^ self at: i - 1 ]
SequenceableCollection >> after: x [ | i | i := self indexOf: x ifAbsent: [ ^ self errorNotFound: x ]. ^ self at: i + 1 ]
SequenceableCollection >> copyFrom: a to: b [ ^ self species fromRaw: (self rawList: self rawList from: a to: b) ]
SequenceableCollection >> copyFrom: a [ ^ self copyFrom: a to: self size ]
SequenceableCollection >> rawList: xs from: a to: b [
	<rholang: 'if (b < a) { ret!([]) } else { if (a > 0 and b <= xs.length()) { ret!(xs.slice(a - 1, b)) } else { $fail } }'>
	^ self errorSubscriptBounds: (a < 1 ifTrue: [ a ] ifFalse: [ b ])
]
SequenceableCollection >> rawAppend: xs to: ys [ <rholang: 'ret!(xs ++ ys)'> ]
SequenceableCollection >> , other [ ^ self species fromRaw: (self rawAppend: self rawList to: other rawList) ]
SequenceableCollection >> copyWith: x [ ^ self species fromRaw: (self rawAppend: self rawList to: { x } rawList) ]
SequenceableCollection >> copyWithFirst: x [ ^ self species fromRaw: (self rawAppend: { x } rawList to: self rawList) ]
SequenceableCollection >> copyWithoutFirst [ ^ self allButFirst ]
SequenceableCollection >> copyWithoutIndex: i [ ^ self copyReplaceFrom: i to: i with: self copyEmpty ]
SequenceableCollection >> errorOutOfBounds [ ^ SubscriptOutOfBounds new signal: 'Indices are out of bounds' ]
SequenceableCollection >> gather: aBlock [ | c | c := OrderedCollection new. self do: [ :e | c addAll: (aBlock value: e) ]. ^ c asArray ]
SequenceableCollection >> asFloatArray [ ^ FloatArray withAll: self ]
SequenceableCollection >> copyAfter: x [ ^ self copyFrom: (self indexOf: x ifAbsent: [ ^ self copyEmpty ]) + 1 to: self size ]
SequenceableCollection >> copyUpTo: x [ ^ self copyFrom: 1 to: (self indexOf: x ifAbsent: [ ^ self copy ]) - 1 ]
SequenceableCollection >> copyAfterLast: x [ | i | i := self lastIndexOf: x. ^ i = 0 ifTrue: [ self copyEmpty ] ifFalse: [ self copyFrom: i + 1 to: self size ] ]
SequenceableCollection >> copyUpThrough: x [ ^ self copyFrom: 1 to: (self indexOf: x ifAbsent: [ ^ self copy ]) ]
SequenceableCollection >> copyUpToLast: x [ | i | i := self lastIndexOf: x. ^ i = 0 ifTrue: [ self copy ] ifFalse: [ self copyFrom: 1 to: i - 1 ] ]
SequenceableCollection >> copyReplaceFrom: a to: b with: c [ ^ (self copyFrom: 1 to: a - 1) , c , (self copyFrom: b + 1 to: self size) ]
SequenceableCollection >> copyReplaceAll: old with: new [ | out i |
	out := OrderedCollection new. i := 1.
	[ i <= self size ] whileTrue: [
		(i + old size - 1 <= self size and: [ (self copyFrom: i to: i + old size - 1) hasEqualElements: old ])
			ifTrue: [ out addAll: new. i := i + old size ]
			ifFalse: [ out addLast: (self at: i). i := i + 1 ] ].
	^ out as: self species
]
SequenceableCollection >> forceTo: n paddingWith: x [ | c | c := self asOrderedCollection. [ c size < n ] whileTrue: [ c addLast: x ]. ^ (c first: n) as: self species ]
SequenceableCollection >> grownBy: n [ ^ (self class new: self size + n) replaceFrom: 1 to: self size with: self startingAt: 1 ]
SequenceableCollection >> reversed [ | c | c := OrderedCollection new. self reverseDo: [ :e | c addLast: e ]. ^ self species fromRaw: c rawList ]
SequenceableCollection >> reverse [ ^ self reversed ]
SequenceableCollection >> replaceFrom: a to: b with: other [ ^ self replaceFrom: a to: b with: other startingAt: 1 ]
SequenceableCollection >> replaceFrom: a to: b with: other startingAt: s [ | src |
	src := other copyFrom: s to: s + b - a.
	a to: b do: [ :i | self at: i put: (src at: i - a + 1) ]
]
SequenceableCollection >> replace: aBlock [ 1 to: self size do: [ :i | self at: i put: (aBlock value: (self at: i)) ] ]
SequenceableCollection >> replaceAll: old with: new [ 1 to: self size do: [ :i | (self at: i) = old ifTrue: [ self at: i put: new ] ] ]
SequenceableCollection >> swap: i with: j [ | t | t := self at: i. self at: i put: (self at: j). self at: j put: t ]
SequenceableCollection >> beginsWith: other [
	self size < other size ifTrue: [ ^ false ].
	1 to: other size do: [ :i | (self at: i) = (other at: i) ifFalse: [ ^ false ] ].
	^ true
]
SequenceableCollection >> endsWith: other [ | d |
	d := self size - other size.
	d < 0 ifTrue: [ ^ false ].
	1 to: other size do: [ :i | (self at: d + i) = (other at: i) ifFalse: [ ^ false ] ].
	^ true
]
SequenceableCollection >> startsWith: other [ ^ self beginsWith: other ]
SequenceableCollection >> indexOfSubCollection: sub startingAt: start [
	sub isEmpty ifTrue: [ ^ 0 ].
	start to: self size - sub size + 1 do: [ :i | ((self copyFrom: i to: i + sub size - 1) hasEqualElements: sub) ifTrue: [ ^ i ] ].
	^ 0
]
SequenceableCollection >> indexOfSubCollection: sub [ ^ self indexOfSubCollection: sub startingAt: 1 ]
SequenceableCollection >> splitOn: x [ | out start |
	out := OrderedCollection new. start := 1.
	1 to: self size do: [ :i | (x isBlock ifTrue: [ x value: (self at: i) ] ifFalse: [ (self at: i) = x ]) ifTrue: [ out addLast: (self copyFrom: start to: i - 1). start := i + 1 ] ].
	out addLast: (self copyFrom: start to: self size).
	^ out
]
SequenceableCollection >> hasEqualElements: other [
	self size = other size ifFalse: [ ^ false ].
	1 to: self size do: [ :i | (self at: i) = (other at: i) ifFalse: [ ^ false ] ].
	^ true
]
SequenceableCollection >> = other [
	self == other ifTrue: [ ^ true ].
	^ self species == other species and: [ self hasEqualElements: other ]
]
SequenceableCollection >> hash [ | h | h := self size. self do: [ :e | h := (h * 31 + e hash) \\ 1073741789 ]. ^ h ]
SequenceableCollection >> sort [ ^ self sort: nil ]
SequenceableCollection >> sort: aBlock [ self rawList: (self rawSort: self rawList with: (self sorter: aBlock)) ]
SequenceableCollection >> sorter: aBlock [ ^ aBlock isSymbol ifTrue: [ [ :a :b | (a perform: aBlock) <= (b perform: aBlock) ] ] ifFalse: [ aBlock isNil ifTrue: [ nil ] ifFalse: [ aBlock numArgs = 1 ifTrue: [ [ :a :b | (aBlock value: a) <= (aBlock value: b) ] ] ifFalse: [ aBlock ] ] ] ]
SequenceableCollection >> sorted [ ^ self sorted: nil ]
SequenceableCollection >> sorted: aBlock [ ^ self species fromRaw: (self rawSort: self rawList with: (self sorter: aBlock)) ]
SequenceableCollection >> sortBy: aBlock [ ^ self sort: aBlock ]
SequenceableCollection >> isSorted [ 2 to: self size do: [ :i | (self at: i - 1) <= (self at: i) ifFalse: [ ^ false ] ]. ^ true ]
SequenceableCollection >> isSortedBy: aBlock [ 2 to: self size do: [ :i | (aBlock value: (self at: i - 1) value: (self at: i)) ifFalse: [ ^ false ] ]. ^ true ]
SequenceableCollection >> rawList: aList [ <rholang: 'match self { (_, o) => { for (@iv, _ <- $state(o)) { $state(o)!(iv, aList) | ret!(self) } } }'> ]
SequenceableCollection >> readStream [ ^ ReadStream on: self ]
SequenceableCollection >> writeStream [ ^ WriteStream on: self ]
SequenceableCollection >> readStreamDo: aBlock [ ^ aBlock value: self readStream ]
SequenceableCollection >> isPalindrome [ ^ self hasEqualElements: self reversed ]
SequenceableCollection >> allOccurrencesOf: x [ ^ self select: [ :e | e = x ] ]

Class { #name : 'ArrayedCollection', #superclass : 'SequenceableCollection', #category : 'Collections-Abstract' }
ArrayedCollection class >> new [ ^ self new: 0 ]
ArrayedCollection class >> new: n [
	n < 0 ifTrue: [ ^ self error: 'the size of a collection cannot be negative' ].
	^ (self basicNew: n) initialize; yourself
]
ArrayedCollection class >> basicNew: n [ ^ self new: n withAll: self defaultElement ]
ArrayedCollection class >> defaultElement [ ^ nil ]
ArrayedCollection class >> withAll: aCollection [ ^ (self new: aCollection size) rawList: aCollection rawList ]
ArrayedCollection class >> newFrom: c [ ^ (self new: c size) rawList: c rawList ]
ArrayedCollection class >> with: a [ ^ self withAll: { a } ]
ArrayedCollection class >> with: a with: b [ ^ self withAll: { a. b } ]
ArrayedCollection class >> with: a with: b with: c [ ^ self withAll: { a. b. c } ]
ArrayedCollection class >> with: a with: b with: c with: d [ ^ self withAll: { a. b. c. d } ]
ArrayedCollection class >> with: a with: b with: c with: d with: e [ ^ self withAll: { a. b. c. d. e } ]
ArrayedCollection class >> with: a with: b with: c with: d with: e with: f [ ^ self withAll: { a. b. c. d. e. f } ]
Behavior >> lookupSelector: aSymbol [ ^ (self canUnderstand: aSymbol) ifTrue: [ aSymbol ] ifFalse: [ nil ] ]
ArrayedCollection >> size [ ^ self basicSize ]
ArrayedCollection >> add: x [ ^ self shouldNotImplement ]
ArrayedCollection >> flatCollect: aBlock [ | c | c := OrderedCollection new. self do: [ :e | c addAll: (aBlock value: e) ]. ^ self species withAll: c ]

Class { #name : 'Array', #superclass : 'ArrayedCollection', #category : 'Collections-Sequenceable' }
Array >> at: index [
	<rholang: 'match (self, index) { ((_, o), Int) => { for (_, @el <<- $state(o)) { match el {
		[..._] => { if (index > 0 and index <= el.length()) { ret!(el.nth(index - 1)) } else { $send("errorSubscriptBounds:")!(self, index, ctx, *ret) } }
		String => { if (index > 0 and index <= el.length()) { ret!(("Character", el.slice(index - 1, index))) } else { $send("errorSubscriptBounds:")!(self, index, ctx, *ret) } }
		_ => { $send("errorSubscriptBounds:")!(self, index, ctx, *ret) }
	} } } _ => { $fail } }'>
	^ index isInteger ifTrue: [ self errorSubscriptBounds: index ] ifFalse: [ self errorNonIntegerIndex ]
]
Array >> at: index put: value [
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
Array >> isArray [ <rholang: 'ret!(true)'> ]
Array >> isSelfEvaluating [ ^ self allSatisfy: [ :e | e isSelfEvaluating ] ]
Array >> isLiteral [ ^ self allSatisfy: [ :e | e isLiteral ] ]
Array >> rawList [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { ret!(el) } } }'> ]
Array >> size [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { ret!(el.length()) } } }'> ]
Array >> do: aBlock [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { $rt("each")!(el, aBlock, self, ctx, *ret) } } }'> ]
Array >> asArray [ ^ self ]
Array >> copyEmpty [ ^ self species new: 0 ]
Array >> copyWithout: x [ ^ self reject: [ :e | e = x ] ]
Array >> replaceFrom: a to: b with: other startingAt: s [ ^ self rawReplaceFrom: a to: b with: (other copyFrom: s to: s + b - a) rawList ]
Array >> rawReplaceFrom: a to: b with: xs [ <rholang: 'match self { (_, o) => { for (@iv, @el <- $state(o)) { $state(o)!(iv, el.slice(0, a - 1) ++ xs ++ el.slice(b, el.length())) | ret!(self) } } }'> ]
Array >> printOn: aStream [
	self class == Array ifFalse: [ ^ super printOn: aStream ].
	self isLiteral ifTrue: [
		aStream nextPut: $#; nextPut: $(.
		self do: [ :e | aStream print: e ] separatedBy: [ aStream space ].
		^ aStream nextPut: $) ].
	aStream nextPut: ${.
	self do: [ :e | aStream print: e ] separatedBy: [ aStream nextPutAll: '. ' ].
	aStream nextPut: $}
]
Array >> storeOn: aStream [ self printOn: aStream ]

Class { #name : 'WeakArray', #superclass : 'Array', #category : 'Collections-Sequenceable' }
Class { #name : 'ByteArray', #superclass : 'ArrayedCollection', #category : 'Collections-Sequenceable' }
ByteArray class >> defaultElement [ ^ 0 ]
ByteArray >> isByteArray [ ^ true ]
ByteArray class >> readHexFrom: aString [ | s |
	s := aString readStream.
	^ self withAll: ((1 to: aString size // 2) collect: [ :i | s next digitValue * 16 + s next digitValue ])
]
ByteArray >> rawList [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { ret!(el) } } }'> ]
ByteArray >> asByteArray [ ^ self ]
ByteArray >> at: i put: x [
	(x isInteger and: [ x between: 0 and: 255 ]) ifFalse: [ ^ self errorImproperStore ].
	^ self basicAt: i put: x
]
ByteArray >> asString [ ^ String fromRaw: (self rawCollect: self rawList with: [ :b | Character value: b ]) ]
ByteArray >> utf8Decoded [ ^ self asString ]
ByteArray >> hex [ ^ String streamContents: [ :s | self do: [ :b | b printOn: s base: 16 length: 2 padded: true ] ] ]
ByteArray >> printOn: aStream [ aStream nextPutAll: '#['. self do: [ :b | aStream print: b ] separatedBy: [ aStream space ]. aStream nextPut: $] ]

Class { #name : 'Interval', #superclass : 'ArrayedCollection', #instVars : [ 'start', 'stop', 'step' ], #category : 'Collections-Sequenceable' }
Interval class >> from: a to: b [ ^ self basicNewInterval setFrom: a to: b by: 1 ]
Interval class >> from: a to: b by: s [ s = 0 ifTrue: [ ^ self error: 'step must be non-zero' ]. ^ self basicNewInterval setFrom: a to: b by: s ]
Interval class >> basicNewInterval [ <rholang: 'match self { (_, n) => { @(*st, "new", n)!([], *ret) } }'> ]
Interval >> setFrom: a to: b by: s [ start := a. stop := b. step := s ]
Interval >> species [ ^ Array ]
Interval >> isInterval [ ^ true ]
Interval >> first [ ^ start ]
Interval >> last [ ^ stop - ((stop - start) \\ step) ]
Interval >> increment [ ^ step ]
Interval >> start [ ^ start ]
Interval >> stop [ ^ stop ]
Interval >> step [ ^ step ]
Interval >> size [ ^ step < 0 ifTrue: [ start < stop ifTrue: [ 0 ] ifFalse: [ (stop - start) // step + 1 ] ] ifFalse: [ stop < start ifTrue: [ 0 ] ifFalse: [ (stop - start) // step + 1 ] ] ]
Interval >> at: i [ ^ (i isInteger and: [ i >= 1 and: [ i <= self size ] ]) ifTrue: [ start + (step * (i - 1)) ] ifFalse: [ self errorSubscriptBounds: i ] ]
Interval >> at: i put: x [ ^ self error: 'you can not store into an interval' ]
Interval >> do: aBlock [ | i |
	i := start.
	step < 0
		ifTrue: [ [ stop <= i ] whileTrue: [ aBlock value: i. i := i + step ] ]
		ifFalse: [ [ stop >= i ] whileTrue: [ aBlock value: i. i := i + step ] ]
]
Interval >> rawList [ | c | c := OrderedCollection new. self do: [ :e | c addLast: e ]. ^ c rawList ]
Interval >> includes: x [ ^ x isNumber and: [ self anySatisfy: [ :e | e = x ] ] ]
Interval >> reversed [ ^ self isEmpty ifTrue: [ self ] ifFalse: [ Interval from: self last to: start by: step negated ] ]
Interval >> shallowCopy [ ^ Interval from: start to: stop by: step ]
Interval >> printOn: aStream [ aStream nextPut: $(; print: start; nextPutAll: ' to: '; print: stop. step = 1 ifFalse: [ aStream nextPutAll: ' by: '; print: step ]. aStream nextPut: $) ]

Class { #name : 'OrderedCollection', #superclass : 'SequenceableCollection', #category : 'Collections-Sequenceable' }
OrderedCollection class >> new [ ^ self new: 10 ]
OrderedCollection class >> new: n [ ^ n < 0 ifTrue: [ self error: 'the size of a collection cannot be negative' ] ifFalse: [ self basicNew ] ]
OrderedCollection class >> basicNew: n [ ^ self basicNew ]
OrderedCollection class >> newFrom: c [ ^ self withAll: c ]
OrderedCollection class >> withAll: aCollection [ ^ (self new: aCollection size) addAll: aCollection; yourself ]
OrderedCollection class >> fromRaw: aList [ ^ self == OrderedCollection ifTrue: [ super fromRaw: aList ] ifFalse: [ (self new: 10) rawAddAll: aList; yourself ] ]
OrderedCollection >> rawAddAll: aList [ self rawDo: aList with: [ :e | self addLast: e ] ]
OrderedCollection >> rawList [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { ret!(el) } } }'> ]
OrderedCollection >> size [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { ret!(el.length()) } } }'> ]
OrderedCollection >> capacity [ ^ self size max: 10 ]
OrderedCollection >> do: aBlock [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { $rt("each")!(el, aBlock, self, ctx, *ret) } } }'> ]
OrderedCollection >> add: x [ ^ self addLast: x ]
OrderedCollection >> addLast: x [ <rholang: 'match self { (_, o) => { for (@iv, @el <- $state(o)) { $state(o)!(iv, el ++ [x]) | ret!(x) } } }'> ]
OrderedCollection >> addFirst: x [ <rholang: 'match self { (_, o) => { for (@iv, @el <- $state(o)) { $state(o)!(iv, [x] ++ el) | ret!(x) } } }'> ]
OrderedCollection >> addAll: c [ ^ self addAllLast: c ]
OrderedCollection >> addAllLast: c [
	self class == OrderedCollection ifTrue: [ self rawList: (self rawAppend: self rawList to: c rawList) ] ifFalse: [ c do: [ :e | self addLast: e ] ].
	^ c
]
OrderedCollection >> addAllFirst: c [ c reverseDo: [ :e | self addFirst: e ]. ^ c ]
OrderedCollection >> addAllFirstUnlessAlreadyPresent: c [ c reverseDo: [ :e | (self includes: e) ifFalse: [ self addFirst: e ] ]. ^ c ]
OrderedCollection >> add: x beforeIndex: i [ self rawInsert: x at: i. ^ x ]
OrderedCollection >> add: x afterIndex: i [ self rawInsert: x at: i + 1. ^ x ]
OrderedCollection >> insert: x before: i [ self rawInsert: x at: i. ^ x ]
OrderedCollection >> add: x after: y [ | i | i := self indexOf: y. i = 0 ifTrue: [ ^ self errorNotFound: y ]. ^ self add: x afterIndex: i ]
OrderedCollection >> add: x before: y [ | i | i := self indexOf: y. i = 0 ifTrue: [ ^ self errorNotFound: y ]. ^ self add: x beforeIndex: i ]
OrderedCollection >> rawInsert: x at: i [
	<rholang: 'match self { (_, o) => { for (@iv, @el <- $state(o)) { if (i >= 1 and i <= el.length() + 1) { $state(o)!(iv, el.slice(0, i - 1) ++ [x] ++ el.slice(i - 1, el.length())) | ret!(x) } else { $state(o)!(iv, el) | $send("errorSubscriptBounds:")!(self, i, ctx, *ret) } } } }'>
]
OrderedCollection >> removeFirst [
	<rholang: 'match self { (_, o) => { for (@iv, @el <- $state(o)) { match el { [x ...rest] => { $state(o)!(iv, rest) | ret!(x) } _ => { $state(o)!(iv, el) | $send("errorEmptyCollection")!(self, ctx, *ret) } } } } }'>
]
OrderedCollection >> removeLast [
	<rholang: 'match self { (_, o) => { for (@iv, @el <- $state(o)) { match el.length() { 0 => { $state(o)!(iv, el) | $send("errorEmptyCollection")!(self, ctx, *ret) } n => { $state(o)!(iv, el.slice(0, n - 1)) | ret!(el.nth(n - 1)) } } } } }'>
]
OrderedCollection >> removeFirst: n [ | c | n > self size ifTrue: [ ^ CollectionIsEmpty signalWith: self ]. c := (self copyFrom: 1 to: n) asArray. self rawList: (self rawList: self rawList from: n + 1 to: self size). ^ c ]
OrderedCollection >> removeLast: n [ | c | n > self size ifTrue: [ ^ CollectionIsEmpty signalWith: self ]. c := (self copyFrom: self size - n + 1 to: self size) asArray. self rawList: (self rawList: self rawList from: 1 to: self size - n). ^ c ]
OrderedCollection >> removeAt: i [
	<rholang: 'match self { (_, o) => { for (@iv, @el <- $state(o)) { if (i >= 1 and i <= el.length()) { $state(o)!(iv, el.slice(0, i - 1) ++ el.slice(i, el.length())) | ret!(el.nth(i - 1)) } else { $state(o)!(iv, el) | $send("errorSubscriptBounds:")!(self, i, ctx, *ret) } } } }'>
]
OrderedCollection >> removeIndex: i [ self removeAt: i ]
OrderedCollection >> remove: x ifAbsent: aBlock [ | i | i := self indexOf: x. i = 0 ifTrue: [ ^ aBlock value ]. ^ self removeAt: i ]
OrderedCollection >> removeAll [ self rawList: #() rawList ]
OrderedCollection >> reset [ self rawList: #() rawList ]
OrderedCollection >> resetTo: i [ self reset ]
OrderedCollection >> removeAllSuchThat: aBlock [ self rawList: (self reject: aBlock) asArray rawList ]
OrderedCollection >> removeAllOccurrencesOf: x [ self removeAllSuchThat: [ :e | e = x ] ]
OrderedCollection >> removeDuplicates [ | seen | seen := Set new. self removeAllSuchThat: [ :e | (seen includes: e) or: [ seen add: e. false ] ] ]
OrderedCollection >> copyEmpty [ ^ self species new ]
OrderedCollection >> asOrderedCollection [ ^ self class == OrderedCollection ifTrue: [ self ] ifFalse: [ super asOrderedCollection ] ]
OrderedCollection >> , other [ ^ self copy addAll: other; yourself ]
OrderedCollection >> copyWith: x [ ^ self copy add: x; yourself ]
OrderedCollection >> at: i put: x [ ^ self basicAt: i put: x ]
OrderedCollection >> insertAt: i value: x [ ^ self add: x beforeIndex: i ]

Class { #name : 'SortedCollection', #superclass : 'OrderedCollection', #instVars : [ 'sortBlock' ], #category : 'Collections-Sequenceable' }
SortedCollection class >> sortBlock: aBlock [ ^ (self new: 10) setSortBlock: aBlock ]
SortedCollection class >> sortUsing: aBlock [ ^ self sortBlock: aBlock ]
SortedCollection >> setSortBlock: aBlock [ sortBlock := self sorter: aBlock ]
SortedCollection >> sortBlock [ ^ sortBlock ]
SortedCollection >> sortBlock: aBlock [ self setSortBlock: aBlock. super sort: sortBlock ]
SortedCollection >> add: x [ | lo hi mid |
	lo := 1. hi := self size.
	[ lo <= hi ] whileTrue: [
		mid := lo + hi // 2.
		(self should: (self at: mid) precede: x) ifTrue: [ lo := mid + 1 ] ifFalse: [ hi := mid - 1 ] ].
	self rawInsert: x at: lo.
	^ x
]
SortedCollection >> should: a precede: b [ ^ sortBlock isNil ifTrue: [ a <= b ] ifFalse: [ sortBlock value: a value: b ] ]
SortedCollection >> addAll: c [ c do: [ :e | self add: e ]. ^ c ]
SortedCollection >> rawAddAll: aList [ self rawDo: aList with: [ :e | self add: e ] ]
SortedCollection >> addFirst: x [ ^ self shouldNotImplement ]
SortedCollection >> addLast: x [ ^ self shouldNotImplement ]
SortedCollection >> at: i put: x [ ^ self shouldNotImplement ]
SortedCollection >> copyEmpty [ ^ (self species new: 10) setSortBlock: sortBlock ]
SortedCollection >> collect: aBlock [ ^ self asOrderedCollection collect: aBlock ]
SortedCollection >> select: aBlock [ | c | c := self copyEmpty. self do: [ :e | (aBlock value: e) ifTrue: [ c add: e ] ]. ^ c ]
SortedCollection >> copyFrom: a to: b [ | c | c := self copyEmpty. a to: b do: [ :i | c add: (self at: i) ]. ^ c ]
SortedCollection >> median [ ^ self at: self size + 1 // 2 ]

Class { #name : 'LinkedList', #superclass : 'OrderedCollection', #category : 'Collections-Sequenceable' }

"Hashed collections keep a Rholang map from hash key to a list of (key, value) pairs with that key.
`identity` is nil, or true when keys are compared by identity."
Class { #name : 'HashedCollection', #superclass : 'Collection', #instVars : [ 'identity' ], #category : 'Collections-Unordered' }
HashedCollection class >> basicNew [ <rholang: 'match self { (_, n) => { @(*st, "new", n)!({}, *ret) } }'> ]
HashedCollection class >> basicNew: n [ ^ self basicNew ]
HashedCollection class >> new: n [ ^ self new ]
HashedCollection >> rawGet: k [ <rholang: 'new r, a in { $rt("hashedGet")!(self, k, ctx, *r) | for (@(f, x, v) <- r) { ret!([f, x, v]) } }'> ]
HashedCollection >> rawIncludes: k [ <rholang: 'new r in { $rt("hashedGet")!(self, k, ctx, *r) | for (@(f, _, _) <- r) { ret!(f) } }'> ]
HashedCollection >> rawPut: k value: v [ <rholang: 'new r in { $rt("hashedPut")!(self, k, [v], ctx, *r) | for (_ <- r) { ret!(v) } }'> ]
HashedCollection >> rawRemove: k [ <rholang: 'new r in { $rt("hashedPut")!(self, k, [], ctx, *r) | for (@(f, _, _) <- r) { ret!(f) } }'> ]
HashedCollection >> rawPairs [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { $rt("pairs")!(el.toList(), [], *ret) } } }'> ]
HashedCollection >> rawKeys [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { new p in { $rt("pairs")!(el.toList(), [], *p) | for (@ps <- p) { $rt("keysOf")!(ps, [], *ret) } } } } }'> ]
HashedCollection >> rawValues [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { new p in { $rt("pairs")!(el.toList(), [], *p) | for (@ps <- p) { $rt("valuesOf")!(ps, [], *ret) } } } } }'> ]
HashedCollection >> size [ ^ self rawSize: self rawKeys ]
HashedCollection >> isEmpty [ <rholang: 'match self { (_, o) => { for (_, @el <<- $state(o)) { ret!(el.size() == 0) } } }'> ]
HashedCollection >> removeAll [ <rholang: 'match self { (_, o) => { for (@iv, _ <- $state(o)) { $state(o)!(iv, {}) | ret!(self) } } }'> ]
HashedCollection >> rehash [ | old | old := self rawPairs. self removeAll. self rawRestore: old ]
HashedCollection >> rawRestore: ps [ self rawPairs: ps do: [ :k :v | self rawPut: k value: v ] ]
HashedCollection >> rawPairs: ps do: aBlock [ <rholang: '$rt("eachPair")!(ps, aBlock, self, ctx, *ret)'> ]

Class { #name : 'Set', #superclass : 'HashedCollection', #category : 'Collections-Unordered' }
Set >> add: x [ (self rawIncludes: x) ifFalse: [ self rawPut: x value: true ]. ^ x ]
Set >> includes: x [ ^ self rawIncludes: x ]
Set >> remove: x ifAbsent: aBlock [ ^ (self rawRemove: x) ifTrue: [ x ] ifFalse: [ aBlock value ] ]
Set >> do: aBlock [ self rawDo: self rawKeys with: aBlock ]
Set >> rawList [ ^ self rawKeys ]
Set >> like: x [ ^ self like: x ifAbsent: [ nil ] ]
Set >> like: x ifAbsent: aBlock [ | hit | hit := Array fromRaw: (self rawGet: x). ^ hit first ifTrue: [ hit second ] ifFalse: [ aBlock value ] ]
Set >> asSet [ ^ self ]
Set >> = other [ self == other ifTrue: [ ^ true ]. ^ self species == other species and: [ self size = other size and: [ self allSatisfy: [ :e | other includes: e ] ] ] ]
Set >> hash [ ^ self inject: self size into: [ :h :e | h bitXor: e hash ] ]
Class { #name : 'IdentitySet', #superclass : 'Set', #category : 'Collections-Unordered' }
IdentitySet >> initialize [ super initialize. identity := true ]
Class { #name : 'WeakSet', #superclass : 'Set', #category : 'Collections-Unordered' }

Class { #name : 'Dictionary', #superclass : 'HashedCollection', #category : 'Collections-Unordered' }
Dictionary class >> newFrom: aDictionary [ | d | d := self new. (aDictionary isDictionary ifTrue: [ aDictionary associations ] ifFalse: [ aDictionary ]) do: [ :a | d add: a ]. ^ d ]
Dictionary class >> withAll: c [ ^ self newFrom: c ]
Dictionary class >> newFromPairs: anArray [ | d | d := self new. 1 to: anArray size by: 2 do: [ :i | d at: (anArray at: i) put: (anArray at: i + 1) ]. ^ d ]
Dictionary class >> newFromKeys: ks andValues: vs [ | d | d := self new. ks with: vs do: [ :k :v | d at: k put: v ]. ^ d ]
Dictionary >> isDictionary [ ^ true ]
Dictionary >> at: k [ ^ self at: k ifAbsent: [ self errorKeyNotFound: k ] ]
Dictionary >> at: k ifAbsent: aBlock [
	<rholang: 'new r in { $rt("hashedGet")!(self, k, ctx, *r) | for (@(f, _, v) <- r) { if (f) { ret!(v) } else { $send("value")!(aBlock, ctx, *ret) } } }'>
]
Dictionary >> at: k put: v [ <rholang: 'new r in { $rt("hashedPut")!(self, k, [v], ctx, *r) | for (_ <- r) { ret!(v) } }'> ]
Dictionary >> at: k ifAbsentPut: aBlock [ ^ self at: k ifAbsent: [ self at: k put: aBlock value ] ]
Dictionary >> at: k ifPresent: aBlock [ | v | v := self at: k ifAbsent: [ ^ nil ]. ^ aBlock cull: v ]
Dictionary >> at: k ifPresent: aBlock ifAbsent: absentBlock [ | v | v := self at: k ifAbsent: [ ^ absentBlock value ]. ^ aBlock cull: v ]
Dictionary >> at: k ifPresent: aBlock ifAbsentPut: absentBlock [ ^ self at: k ifPresent: aBlock ifAbsent: [ self at: k put: absentBlock value ] ]
Dictionary >> at: k update: aBlock [ ^ self at: k put: (aBlock value: (self at: k)) ]
Dictionary >> at: k update: aBlock initial: init [ ^ self at: k put: (aBlock value: (self at: k ifAbsent: [ init value ])) ]
Dictionary >> add: anAssociation [ self at: anAssociation key put: anAssociation value. ^ anAssociation ]
Dictionary >> addAll: c [ c == self ifFalse: [ c isDictionary ifTrue: [ c keysAndValuesDo: [ :k :v | self at: k put: v ] ] ifFalse: [ c do: [ :a | self add: a ] ] ]. ^ c ]
Dictionary >> includesKey: k [ ^ self rawIncludes: k ]
Dictionary >> includes: x [ ^ self values includes: x ]
Dictionary >> includesAssociation: a [ ^ (self associationAt: a key ifAbsent: [ ^ false ]) = a ]
Dictionary >> removeKey: k [ ^ self removeKey: k ifAbsent: [ self errorKeyNotFound: k ] ]
Dictionary >> removeKey: k ifAbsent: aBlock [
	<rholang: 'new r in { $rt("hashedPut")!(self, k, [], ctx, *r) | for (@(f, _, v) <- r) { if (f) { ret!(v) } else { $send("value")!(aBlock, ctx, *ret) } } }'>
]
Dictionary >> removeKeys: ks [ ^ ks collect: [ :k | self removeKey: k ] ]
Dictionary >> remove: x [ ^ self shouldNotImplement ]
Dictionary >> remove: x ifAbsent: b [ ^ self shouldNotImplement ]
Dictionary >> keys [ ^ Array fromRaw: self rawKeys ]
Dictionary >> values [ ^ Array fromRaw: self rawValues ]
Dictionary >> keysSortedSafely [ ^ self keys sort ]
Dictionary >> associations [ | c | c := OrderedCollection new. self keysAndValuesDo: [ :k :v | c addLast: k -> v ]. ^ c asArray ]
Dictionary >> associationAt: k [ ^ k -> (self at: k) ]
Dictionary >> associationAt: k ifAbsent: b [ | v | v := self at: k ifAbsent: [ ^ b value ]. ^ k -> v ]
Dictionary >> keyAtValue: x [ ^ self keyAtValue: x ifAbsent: [ ValueNotFound signalFor: x ] ]
Dictionary >> keyAtValue: x ifAbsent: b [ self keysAndValuesDo: [ :k :v | v = x ifTrue: [ ^ k ] ]. ^ b value ]
Dictionary >> keyAtIdentityValue: x ifAbsent: b [ self keysAndValuesDo: [ :k :v | v == x ifTrue: [ ^ k ] ]. ^ b value ]
Dictionary >> do: aBlock [ self valuesDo: aBlock ]
Dictionary >> valuesDo: aBlock [ self rawDo: self rawValues with: aBlock ]
Dictionary >> keysDo: aBlock [ self keys do: aBlock ]
Dictionary >> keysAndValuesDo: aBlock [ self rawPairs: self rawPairs do: aBlock ]
Dictionary >> associationsDo: aBlock [ self keysAndValuesDo: [ :k :v | aBlock value: k -> v ] ]
Dictionary >> keysAndValuesRemove: aBlock [ | ks | ks := OrderedCollection new. self keysAndValuesDo: [ :k :v | (aBlock value: k value: v) ifTrue: [ ks add: k ] ]. ks do: [ :k | self removeKey: k ] ]
Dictionary >> collect: aBlock [ | d | d := self copyEmpty. self keysAndValuesDo: [ :k :v | d at: k put: (aBlock value: v) ]. ^ d ]
Dictionary >> select: aBlock [ | d | d := self copyEmpty. self keysAndValuesDo: [ :k :v | (aBlock value: v) ifTrue: [ d at: k put: v ] ]. ^ d ]
Dictionary >> associationsSelect: aBlock [ | d | d := self copyEmpty. self associationsDo: [ :a | (aBlock value: a) ifTrue: [ d add: a ] ]. ^ d ]
Dictionary >> keysSelect: aBlock [ | d | d := self copyEmpty. self keysAndValuesDo: [ :k :v | (aBlock value: k) ifTrue: [ d at: k put: v ] ]. ^ d ]
Dictionary >> detect: aBlock ifNone: b [ self do: [ :v | (aBlock value: v) ifTrue: [ ^ v ] ]. ^ b value ]
Dictionary >> anyOne [ ^ self values first ]
Dictionary >> rawList [ ^ self rawValues ]
Dictionary >> asDictionary [ ^ self ]
Dictionary >> keyAt: k ifAbsent: b [ ^ (self includesKey: k) ifTrue: [ k ] ifFalse: [ b value ] ]
Dictionary >> errorKeyNotFound: k [ ^ KeyNotFound new key: k; signal ]
Dictionary >> isEmptyOrNil [ ^ self isEmpty ]
Dictionary >> = other [
	self == other ifTrue: [ ^ true ].
	(self species == other species and: [ self size = other size ]) ifFalse: [ ^ false ].
	self keysAndValuesDo: [ :k :v | (other at: k ifAbsent: [ ^ false ]) = v ifFalse: [ ^ false ] ].
	^ true
]
Dictionary >> hash [ | h | h := self size. self keysAndValuesDo: [ :k :v | h := h bitXor: k hash ]. ^ h ]
Dictionary >> printElementsOn: aStream [ aStream nextPut: $(. self keysAndValuesDo: [ :k :v | aStream print: k; nextPutAll: '->'; print: v; space ]. aStream nextPut: $) ]
Class { #name : 'IdentityDictionary', #superclass : 'Dictionary', #category : 'Collections-Unordered' }
IdentityDictionary >> initialize [ super initialize. identity := true ]
Class { #name : 'WeakKeyDictionary', #superclass : 'Dictionary', #category : 'Collections-Unordered' }
Class { #name : 'WeakIdentityKeyDictionary', #superclass : 'IdentityDictionary', #category : 'Collections-Unordered' }
Class { #name : 'WeakValueDictionary', #superclass : 'Dictionary', #category : 'Collections-Unordered' }
Class { #name : 'SmallDictionary', #superclass : 'Dictionary', #category : 'Collections-Unordered' }
Class { #name : 'SmallIdentityDictionary', #superclass : 'IdentityDictionary', #category : 'Collections-Unordered' }

Class { #name : 'OrderedDictionary', #superclass : 'Dictionary', #instVars : [ 'orderedKeys' ], #category : 'Collections-Unordered' }
OrderedDictionary >> initialize [ super initialize. orderedKeys := OrderedCollection new ]
OrderedDictionary >> postCopy [ super postCopy. orderedKeys := orderedKeys copy ]
OrderedDictionary >> at: k put: v [ (self includesKey: k) ifFalse: [ orderedKeys addLast: k ]. ^ super at: k put: v ]
OrderedDictionary >> removeKey: k ifAbsent: aBlock [ (self includesKey: k) ifFalse: [ ^ aBlock value ]. orderedKeys remove: k. ^ super removeKey: k ifAbsent: aBlock ]
OrderedDictionary >> removeAll [ orderedKeys := OrderedCollection new. ^ super removeAll ]
OrderedDictionary >> keys [ ^ orderedKeys asArray ]
OrderedDictionary >> keysAndValuesDo: aBlock [ orderedKeys do: [ :k | aBlock value: k value: (self at: k) ] ]
OrderedDictionary >> values [ ^ orderedKeys asArray collect: [ :k | self at: k ] ]
OrderedDictionary >> valuesDo: aBlock [ self values do: aBlock ]
OrderedDictionary >> rawList [ ^ self values rawList ]
Class { #name : 'OrderPreservingDictionary', #superclass : 'OrderedDictionary', #category : 'Collections-Unordered' }

Class { #name : 'Bag', #superclass : 'Collection', #instVars : [ 'contents' ], #category : 'Collections-Unordered' }
Bag class >> new: n [ ^ self new ]
Bag >> initialize [ super initialize. contents := Dictionary new ]
Bag >> postCopy [ contents := contents copy ]
Bag >> add: x [ self add: x withOccurrences: 1. ^ x ]
Bag >> add: x withOccurrences: n [ contents at: x put: (contents at: x ifAbsent: [ 0 ]) + n. ^ x ]
Bag >> remove: x ifAbsent: b [ | n | n := contents at: x ifAbsent: [ ^ b value ]. n = 1 ifTrue: [ contents removeKey: x ] ifFalse: [ contents at: x put: n - 1 ]. ^ x ]
Bag >> occurrencesOf: x [ ^ contents at: x ifAbsent: [ 0 ] ]
Bag >> includes: x [ ^ contents includesKey: x ]
Bag >> size [ ^ contents inject: 0 into: [ :a :n | a + n ] ]
Bag >> do: aBlock [ contents keysAndValuesDo: [ :k :n | n timesRepeat: [ aBlock value: k ] ] ]
Bag >> asSet [ ^ contents keys asSet ]
Bag >> valuesAndCounts [ ^ contents ]
Bag >> sortedCounts [ ^ (contents associations collect: [ :a | a value -> a key ]) sort: [ :a :b | a key >= b key ] ]
Bag >> = other [ ^ self class == other class and: [ contents = other valuesAndCounts ] ]

Class { #name : 'IntegerArray', #superclass : 'Array', #category : 'Collections-Arrayed' }
IntegerArray class >> new: n [ ^ self new: n withAll: 0 ]
Class { #name : 'WordArray', #superclass : 'IntegerArray', #category : 'Collections-Arrayed' }
Class { #name : 'FloatArray', #superclass : 'Array', #category : 'Collections-Arrayed' }
FloatArray class >> defaultElement [ ^ 0.0 ]
FloatArray class >> withAll: aCollection [ ^ super withAll: (aCollection asArray collect: [ :e | e asFloat ]) ]
FloatArray class >> newFrom: c [ ^ self withAll: c ]
FloatArray >> at: i put: x [ ^ super at: i put: x asFloat ]
FloatArray >> asFloatArray [ ^ self ]
"The elements are as exact as any other Float here."
Class { #name : 'Float32Array', #superclass : 'FloatArray', #category : 'Collections-Arrayed' }
Class { #name : 'Float64Array', #superclass : 'FloatArray', #category : 'Collections-Arrayed' }

"What `#name ascending` and `[ :x | ... ] descending` answer: a block for sorting."
BlockClosure >> ascending [ ^ self sortFunction: true ]
BlockClosure >> descending [ ^ self sortFunction: false ]
BlockClosure >> sortFunction: up [
	^ self numArgs = 2
		ifTrue: [ up ifTrue: [ self ] ifFalse: [ [ :a :b | self value: b value: a ] ] ]
		ifFalse: [ up ifTrue: [ [ :a :b | (self value: a) <= (self value: b) ] ] ifFalse: [ [ :a :b | (self value: a) >= (self value: b) ] ] ]
]
Symbol >> ascending [ ^ [ :x | x perform: self ] ascending ]
Symbol >> descending [ ^ [ :x | x perform: self ] descending ]
