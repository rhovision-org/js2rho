"The payload of a Character is a string of one character."
Class { #name : 'Character', #superclass : 'Magnitude', #category : 'Collections-Strings' }
Character class >> value: n [ <rholang: '$rt("char")!(n, ctx, *ret)'> ]
Character class >> codePoint: n [ <rholang: '$rt("char")!(n, ctx, *ret)'> ]
Character class >> new [ ^ self error: 'cannot create new characters' ]
Character class >> digitValue: n [ ^ '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ' at: n + 1 ]
Character class >> cr [ ^ self value: 13 ]
Character class >> lf [ ^ self value: 10 ]
Character class >> tab [ ^ self value: 9 ]
Character class >> space [ ^ $  ]
Character class >> null [ ^ self value: 0 ]
Character class >> nbsp [ ^ self value: 160 ]
Character class >> escape [ ^ self value: 27 ]
Character class >> backspace [ ^ self value: 8 ]
Character class >> newPage [ ^ self value: 12 ]
Character class >> delete [ ^ self value: 127 ]
Character class >> allCharacters [ ^ (0 to: 255) collect: [ :i | self value: i ] ]
Character class >> allByteCharacters [ ^ String withAll: self allCharacters ]
Character class >> alphabet [ ^ 'abcdefghijklmnopqrstuvwxyz' ]
Character >> isCharacter [ <rholang: 'ret!(true)'> ]
Character >> isLiteral [ <rholang: 'ret!(true)'> ]
Character >> value [ <rholang: 'match self { (_, c) => { $rt("code")!(c, *ret) } }'> ]
Character >> asInteger [ <rholang: 'match self { (_, c) => { $rt("code")!(c, *ret) } }'> ]
Character >> codePoint [ ^ self value ]
Character >> charCode [ ^ self value ]
Character >> asciiValue [ ^ self value ]
Character >> asUnicode [ ^ self value ]
Character >> hash [ ^ self value ]
Character >> = other [ <rholang: 'ret!(self == other)'> ]
Character >> < other [ <rholang: 'match (self, other) { ((_, a), ("Character", b)) => { ret!(a < b) } _ => { $fail } }'> ^ self error: 'a character was expected' ]
Character >> > other [ <rholang: 'match (self, other) { ((_, a), ("Character", b)) => { ret!(a > b) } _ => { $fail } }'> ^ self error: 'a character was expected' ]
Character >> <= other [ <rholang: 'match (self, other) { ((_, a), ("Character", b)) => { ret!(a <= b) } _ => { $fail } }'> ^ self error: 'a character was expected' ]
Character >> >= other [ <rholang: 'match (self, other) { ((_, a), ("Character", b)) => { ret!(a >= b) } _ => { $fail } }'> ^ self error: 'a character was expected' ]
Character >> between: a and: b [
	<rholang: 'match (self, a, b) { ((_, c), ("Character", x), ("Character", y)) => { ret!(x <= c and c <= y) } _ => { $fail } }'>
	^ self >= a and: [ self <= b ]
]
Character >> isDigit [ <rholang: 'match self { (_, c) => { ret!("0" <= c and c <= "9") } }'> ]
Character >> isLetter [ <rholang: 'match self { (_, c) => { ret!(c.toUpperCase() != c.toLowerCase() or c == "ª" or c == "º") } }'> ]
Character >> isAlphaNumeric [ <rholang: 'match self { (_, c) => { ret!(("0" <= c and c <= "9") or c.toUpperCase() != c.toLowerCase()) } }'> ]
Character >> isUppercase [ <rholang: 'match self { (_, c) => { ret!(c.toLowerCase() != c) } }'> ]
Character >> isLowercase [ <rholang: 'match self { (_, c) => { ret!(c.toUpperCase() != c) } }'> ]
Character >> isSeparator [ <rholang: 'match self { (_, c) => { match c.toUtf8Bytes().nth(0) { n => { ret!(n == 32 or (n >= 9 and n <= 13)) } } } }'> ]
Character >> isSpaceSeparator [ ^ self = $  ]
Character >> isVowel [ <rholang: 'match self { (_, c) => { ret!("AEIOUaeiou".contains(c)) } }'> ]
Character >> isSpecial [ <rholang: 'match self { (_, c) => { ret!("+-/\*~<>=@,%|&?!".contains(c)) } }'> ]
Character >> asUppercase [ <rholang: 'match self { (c, s) => { if (s.toUpperCase().length() == 1) { ret!((c, s.toUpperCase())) } else { ret!(self) } } }'> ]
Character >> sameAs: other [ ^ self asLowercase = other asLowercase ]
Character >> asLowercase [ <rholang: 'match self { (c, s) => { if (s.toLowerCase().length() == 1) { ret!((c, s.toLowerCase())) } else { ret!(self) } } }'> ]
Character >> digitValue [
	<rholang: 'match self { (_, c) => { ret!("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ".indexOf(c.toUpperCase())) } }'>
]
Character >> asCharacter [ ^ self ]
Character >> asString [ <rholang: 'match self { (_, c) => { ret!(c) } }'> ]
Character >> asSymbol [ ^ self asString asSymbol ]
Character >> displayString [ ^ self asString ]
Character >> displayStringOn: aStream [ aStream nextPut: self ]
Character >> join: aCollection [ ^ self asString join: aCollection ]
Character >> to: other [ ^ (self value to: other value) collect: [ :n | Character value: n ] ]
Character >> printOn: aStream [ | v |
	v := self value.
	(v > 32 and: [ v ~= 127 ]) ifTrue: [ ^ aStream nextPut: $$; nextPut: self ].
	v = 32 ifTrue: [ ^ aStream nextPutAll: 'Character space' ].
	v = 13 ifTrue: [ ^ aStream nextPutAll: 'Character cr' ].
	v = 10 ifTrue: [ ^ aStream nextPutAll: 'Character lf' ].
	v = 9 ifTrue: [ ^ aStream nextPutAll: 'Character tab' ].
	aStream nextPutAll: 'Character value: '; print: v
]

"A String is a Rholang string. `String new: n` makes an object that can be changed in place; it
holds a Rholang string and answers the same messages. A literal or computed string is a value, so
at:put: on one is an error, as it is for literals in Pharo."
Class { #name : 'String', #superclass : 'ArrayedCollection', #category : 'Collections-Strings' }
String class >> new [ <rholang: 'ret!("")'> ]
String class >> new: n [ ^ self basicNew: n ]
String class >> basicNew: n [ <rholang: 'new o in { $rt("char")!(0, ctx, *o) | for (@(_, z) <- o) { new s in { $rt("repeat")!(z, n, *s) | for (@t <- s) { $new("String")!(t, *ret) } } } }'> ]
String class >> new: n withAll: aCharacter [ <rholang: 'match aCharacter { (_, c) => { $rt("repeat")!(c, n, *ret) } }'> ]
String class >> withAll: aCollection [ ^ self fromRaw: aCollection rawList ]
String class >> fromRaw: aList [ <rholang: 'new r in { $rt("joinChars")!(aList, "", *r) | for (@s <- r) { match s { Nil => { $fail } _ => { ret!(s) } } } }'> ^ self error: 'Improper store into indexable object' ]
String class >> with: a [ ^ self fromRaw: { a } rawList ]
String class >> newFrom: c [ ^ self withAll: c ]
String class >> cr [ ^ self with: Character cr ]
String class >> lf [ ^ self with: Character lf ]
String class >> crlf [ ^ self with: Character cr with: Character lf ]
String class >> tab [ ^ self with: Character tab ]
String class >> space [ ^ ' ' ]
String class >> empty [ ^ '' ]
String class >> readFrom: aStream [ ^ aStream upToEnd ]
String class >> streamContents: aBlock [ | s | s := WriteStream on: ''. aBlock value: s. ^ s contents ]
String >> isString [ <rholang: 'ret!(true)'> ]
String >> isLiteral [ <rholang: 'ret!(true)'> ]
String >> isByteString [ ^ true ]
String >> isWideString [ ^ false ]
String >> species [ ^ String ]
String >> asNativeString [ <rholang: '$rt("text")!(self, *ret)'> ]
String >> asString [ <rholang: '$rt("text")!(self, *ret)'> ]
String >> size [ <rholang: 'match self { String => { ret!(self.length()) } (_, String) => { match self { (_, s) => { ret!(s.length()) } } } _ => { $fail } }'> ^ self asNativeString size ]
String >> at: index [
	<rholang: 'match (self, index) { (String, Int) => { if (index > 0 and index <= self.length()) { ret!(("Character", self.slice(index - 1, index))) } else { $fail } } _ => { $fail } }'>
	(self isNativeString and: [ self isSymbol not ]) ifTrue: [ ^ index isInteger ifTrue: [ self errorSubscriptBounds: index ] ifFalse: [ self errorNonIntegerIndex ] ].
	^ self asNativeString at: index
]
String >> at: index put: aCharacter [
	self isNativeString ifTrue: [ ^ self error: 'this string is a value and cannot be changed; use a copy made with String new: or a stream' ].
	^ self basicAt: index put: aCharacter
]
String >> isNativeString [ <rholang: 'match self { String => { ret!(true) } (_, String) => { ret!(true) } _ => { ret!(false) } }'> ]
String >> shallowCopy [ ^ self asNativeString ]
String >> rawList [ <rholang: 'match self { String => { $rt("chars")!(self.split(""), [], *ret) } _ => { $fail } }'> ^ self asNativeString rawList ]
String >> do: aBlock [ self rawDo: self rawList with: aBlock ]
String >> rawDo: xs with: aBlock [ <rholang: '$rt("each")!(xs, aBlock, self, ctx, *ret)'> ]
String >> = other [
	<rholang: 'match (self, other) { (String, String) => { ret!(self == other) } (String, ("Symbol", s)) => { ret!(self == s) }
		(("Symbol", s), String) => { ret!(s == other) } (("Symbol", _), ("Symbol", _)) => { ret!(self == other) } (_, Nil) => { ret!(false) } _ => { $fail } }'>
	^ other isString and: [ other isSymbolOrString and: [ self asNativeString = other asNativeString ] ]
]
String >> isSymbolOrString [ ^ true ]
String >> hash [ <rholang: 'match self { String => { match self.toByteArray() { b => { match b.length() { n => {
	ret!(((((b.nth(n - 1) * 31 + b.nth(n / 2)) * 31 + b.nth(n / 3)) * 31 + b.nth(n / 4)) * 31 + b.nth(n - n / 5 - 1)) * 31 + n) } } } } } _ => { $fail } }'>
	^ self asNativeString hash
]
String >> , other [
	<rholang: 'match (self, other) { (String, String) => { ret!(self ++ other) } (String, ("Symbol", s)) => { ret!(self ++ s) } _ => { $fail } }'>
	^ other isString
		ifTrue: [ self asNativeString , other asNativeString ]
		ifFalse: [ other isCollection ifTrue: [ super , other ] ifFalse: [ self asNativeString , other asString ] ]
]
String >> compareTo: other [ <rholang: 'if (self < other) { ret!(-1) } else { if (self == other) { ret!(0) } else { ret!(1) } }'> ]
String >> < other [ ^ (self asNativeString compareTo: other asNativeString) < 0 ]
String >> <= other [ ^ (self asNativeString compareTo: other asNativeString) <= 0 ]
String >> > other [ ^ (self asNativeString compareTo: other asNativeString) > 0 ]
String >> >= other [ ^ (self asNativeString compareTo: other asNativeString) >= 0 ]
String >> sameAs: other [ ^ self asLowercase = other asLowercase ]
String >> caseInsensitiveLessOrEqual: other [ ^ self asLowercase <= other asLowercase ]
String >> caseSensitiveLessOrEqual: other [ ^ self <= other ]
String >> copyFrom: a to: b [
	<rholang: 'match (self, a, b) { (String, Int, Int) => { if (b < a) { ret!("") } else { if (a > 0 and b <= self.length()) { ret!(self.slice(a - 1, b)) } else { $fail } } } _ => { $fail } }'>
	self isNativeString ifTrue: [ self isSymbol ifFalse: [ ^ self errorSubscriptBounds: (a < 1 ifTrue: [ a ] ifFalse: [ b ]) ] ].
	^ self asNativeString copyFrom: a to: b
]
String >> asLowercase [ <rholang: 'match self { String => { ret!(self.toLowerCase()) } _ => { $fail } }'> ^ self asNativeString asLowercase ]
String >> asUppercase [ <rholang: 'match self { String => { ret!(self.toUpperCase()) } _ => { $fail } }'> ^ self asNativeString asUppercase ]
String >> capitalized [ <rholang: 'match self { String => { ret!(self.capitalize()) } _ => { $fail } }'> ^ self asNativeString capitalized ]
String >> asCapitalized [ ^ self capitalized ]
String >> uncapitalized [ ^ self isEmpty ifTrue: [ self ] ifFalse: [ (self first: 1) asLowercase , self allButFirst ] ]
String >> reversed [ <rholang: 'match self { String => { ret!(self.reverse()) } _ => { $fail } }'> ^ self asNativeString reversed ]
String >> reverse [ ^ self reversed ]
String >> trimBoth [ <rholang: 'match self { String => { ret!(self.trim()) } _ => { $fail } }'> ^ self asNativeString trimBoth ]
String >> trimmed [ ^ self trimBoth ]
String >> trim [ ^ self trimBoth ]
String >> withBlanksTrimmed [ ^ self trimBoth ]
String >> trimLeft [ ^ self trimLeft: [ :c | c isSeparator ] ]
String >> trimRight [ ^ self trimRight: [ :c | c isSeparator ] ]
String >> trimBoth: aBlock [ ^ (self trimLeft: aBlock) trimRight: aBlock ]
String >> trimLeft: aBlock [ | i | i := 1. [ i <= self size and: [ aBlock value: (self at: i) ] ] whileTrue: [ i := i + 1 ]. ^ self copyFrom: i to: self size ]
String >> trimRight: aBlock [ | i | i := self size. [ i > 0 and: [ aBlock value: (self at: i) ] ] whileTrue: [ i := i - 1 ]. ^ self copyFrom: 1 to: i ]
String >> asSymbol [ <rholang: 'new r in { $rt("text")!(self, *r) | for (@s <- r) { ret!(("Symbol", s)) } }'> ]
String >> asByteArray [ ^ self utf8Encoded ]
String >> utf8Encoded [ ^ ByteArray fromRaw: self asByteArrayRaw ]
String >> asByteArrayRaw [ <rholang: 'match self { String => { $rt("bytesToList")!(self.toUtf8Bytes(), [], *ret) } _ => { $fail } }'> ^ self asNativeString asByteArrayRaw ]
String >> indexOfRaw: s from: i [ <rholang: 'ret!(self.indexOf(s, i - 1) + 1)'> ]
String >> findString: s [ ^ self findString: s startingAt: 1 ]
String >> findString: s startingAt: i [ ^ self asNativeString indexOfRaw: s asNativeString from: i ]
String >> findString: s startingAt: i caseSensitive: b [ ^ b ifTrue: [ self findString: s startingAt: i ] ifFalse: [ self asLowercase findString: s asLowercase startingAt: i ] ]
String >> indexOfSubCollection: s [ ^ self findString: s asString startingAt: 1 ]
String >> indexOfSubCollection: s startingAt: i [ ^ self findString: s asString startingAt: i ]
String >> allRangesOfSubstring: s [ | out i |
	out := OrderedCollection new. i := 0.
	s isEmpty ifTrue: [ ^ out ].
	[ i := self findString: s startingAt: i + 1. i > 0 ] whileTrue: [ out addLast: (i to: i + s size - 1). i := i + s size - 1 ].
	^ out
]
String >> includesSubstring: s [ ^ (self findString: s startingAt: 1) > 0 ]
String >> includesSubstring: s caseSensitive: b [ ^ (self findString: s startingAt: 1 caseSensitive: b) > 0 ]
String >> includesSubString: s [ ^ self includesSubstring: s ]
String >> beginsWith: s [ ^ s isString ifTrue: [ self asNativeString startsWithRaw: s asNativeString ] ifFalse: [ super beginsWith: s ] ]
String >> startsWith: s [ ^ self beginsWith: s ]
String >> endsWith: s [ ^ s isString ifTrue: [ self asNativeString endsWithRaw: s asNativeString ] ifFalse: [ super endsWith: s ] ]
String >> startsWithRaw: s [ <rholang: 'ret!(self.startsWith(s))'> ]
String >> endsWithRaw: s [ <rholang: 'ret!(self.endsWith(s))'> ]
String >> includes: x [ ^ x isCharacter and: [ self includesSubstring: x asString ] ]
String >> indexOf: x [ ^ x isCharacter ifTrue: [ self asNativeString indexOfRaw: x asString from: 1 ] ifFalse: [ 0 ] ]
String >> copyReplaceAll: old with: new [ ^ self asNativeString replaceRaw: old asString with: new asString ]
String >> replaceRaw: a with: b [ <rholang: 'ret!(self.replace(a, b))'> ]
String >> splitRaw: s [ <rholang: 'ret!(self.split(s))'> ]
String >> splitOn: x [ ^ (x isString or: [ x isCharacter ]) ifTrue: [ OrderedCollection fromRaw: (self asNativeString splitRaw: x asString) ] ifFalse: [ super splitOn: x ] ]
String >> lines [ | s | s := self copyReplaceAll: String crlf with: String cr. s := s copyReplaceAll: String lf with: String cr.
	(s endsWith: String cr) ifTrue: [ s := s allButLast ]. ^ s isEmpty ifTrue: [ #() ] ifFalse: [ (s splitOn: Character cr) asArray ] ]
String >> linesDo: aBlock [ self lines do: aBlock ]
String >> lineCount [ ^ self lines size ]
String >> substrings [ ^ self substrings: ' ', String tab , String crlf ]
String >> substrings: separators [ | out word seps |
	out := OrderedCollection new. word := ''. seps := separators asString.
	self do: [ :c | (seps includes: c)
		ifTrue: [ word isEmpty ifFalse: [ out add: word ]. word := '' ]
		ifFalse: [ word := word , c asString ] ].
	word isEmpty ifFalse: [ out add: word ].
	^ out asArray
]
String >> subStrings: separators [ ^ self substrings: separators ]
String >> subStrings [ ^ self substrings ]
String >> findTokens: separators [ ^ (self substrings: separators) asOrderedCollection ]
String >> charactersExactlyMatching: aString [ | n | n := self size min: aString size. 1 to: n do: [ :i | (self at: i) = (aString at: i) ifFalse: [ ^ i - 1 ] ]. ^ n ]
String >> withoutPrefix: s [ ^ (self beginsWith: s) ifTrue: [ self copyFrom: s size + 1 to: self size ] ifFalse: [ self ] ]
String >> withoutSuffix: s [ ^ (self endsWith: s) ifTrue: [ self copyFrom: 1 to: self size - s size ] ifFalse: [ self ] ]
String >> withInternalLineEndings [ ^ (self copyReplaceAll: String crlf with: String cr) copyReplaceAll: String lf with: String cr ]
String >> withUnixLineEndings [ ^ (self copyReplaceAll: String crlf with: String lf) copyReplaceAll: String cr with: String lf ]
String >> withSqueakLineEndings [ ^ self withInternalLineEndings ]
String >> join: aCollection [ | s first |
	s := WriteStream on: ''. first := true.
	aCollection do: [ :e | first ifTrue: [ first := false ] ifFalse: [ s nextPutAll: self ]. s nextPutAll: e asString ].
	^ s contents
]
String >> format: arguments [ | s in |
	s := WriteStream on: ''. in := self readStream.
	[ in atEnd ] whileFalse: [ | c |
		c := in next.
		c = ${ ifTrue: [ | k | k := in upTo: $}. s nextPutAll: (arguments at: (k first isDigit ifTrue: [ k asInteger ] ifFalse: [ k ])) asString ]
			ifFalse: [ (c = $\ and: [ in atEnd not ]) ifTrue: [ s nextPut: in next ] ifFalse: [ s nextPut: c ] ] ].
	^ s contents
]
String >> padLeftTo: n [ ^ self padLeftTo: n with: $  ]
String >> padLeftTo: n with: c [ ^ self size >= n ifTrue: [ self ] ifFalse: [ (String new: n - self size withAll: c) , self ] ]
String >> padRightTo: n [ ^ self padRightTo: n with: $  ]
String >> padRightTo: n with: c [ ^ self size >= n ifTrue: [ self ] ifFalse: [ self , (String new: n - self size withAll: c) ] ]
String >> padLeft: n [ ^ self padLeftTo: n ]
String >> occurrencesOfString: s [ ^ (self asNativeString splitOn: s) size - 1 ]
String >> isAllDigits [ ^ self allSatisfy: [ :c | c isDigit ] ]
String >> isAllLetters [ ^ self allSatisfy: [ :c | c isLetter ] ]
String >> isAllSeparators [ ^ self allSatisfy: [ :c | c isSeparator ] ]
String >> isAllAlphaNumerics [ ^ self allSatisfy: [ :c | c isAlphaNumeric ] ]
String >> asInteger [ | digits |
	digits := self select: [ :c | c isDigit ].
	digits isEmpty ifTrue: [ ^ nil ].
	^ (self includes: $-) ifTrue: [ digits rawAsInteger negated ] ifFalse: [ digits rawAsInteger ]
]
String >> rawAsInteger [ <rholang: '$rt("norm")!(self.toBigInt(), *ret)'> ]
String >> asNumber [ ^ NumberParser parse: self trimBoth ]
String >> asUnsignedInteger [ ^ self asInteger ]
String >> numArgs [
	self isEmpty ifTrue: [ ^ -1 ].
	(self first isLetter or: [ self first = $_ ]) ifFalse: [ ^ 1 ].
	^ self occurrencesOf: $:
]
String >> asText [ ^ self ]
String >> contents [ ^ self ]
String >> asArray [ ^ Array fromRaw: self rawList ]
String >> asDate [ ^ Date readFrom: self readStream ]
String >> asTime [ ^ Time readFrom: self readStream ]
String >> asDateAndTime [ ^ DateAndTime readFrom: self readStream ]
String >> withCRs [ ^ self copyReplaceAll: '\' with: String cr ]
String >> isEmptyOrNil [ ^ self isEmpty ]
String >> isAsciiString [ ^ self allSatisfy: [ :c | c value < 128 ] ]
String >> select: aBlock [ ^ String streamContents: [ :s | self do: [ :c | (aBlock value: c) ifTrue: [ s nextPut: c ] ] ] ]
String >> reject: aBlock [ ^ self select: [ :c | (aBlock value: c) not ] ]
String >> collect: aBlock [ ^ String fromRaw: (self rawCollect: self rawList with: aBlock) ]
String >> asComment [ ^ '"' , self , '"' ]
String >> translated [ ^ self ]
String >> translateToLowercase [ ^ self asLowercase ]
String >> readStream [ ^ ReadStream on: self asNativeString ]
String >> printString [ ^ '''' , (self copyReplaceAll: '''' with: '''''') , '''' ]
String >> printOn: aStream [ aStream nextPutAll: self printString ]
String >> storeOn: aStream [ aStream nextPutAll: self printString ]
String >> storeString [ ^ self printString ]
String >> displayString [ ^ self asNativeString ]
String >> displayStringOn: aStream [ aStream nextPutAll: self ]
String >> asSet [ ^ Set withAll: self ]
String >> sort [ ^ self error: 'this string is a value and cannot be changed' ]
String >> % aDictionaryOrArray [ ^ self format: aDictionaryOrArray ]
String >> putOn: aStream [ aStream nextPutAll: self ]

Character class >> euro [ ^ $€ ]
Class { #name : 'Symbol', #superclass : 'String', #category : 'Collections-Strings' }
Symbol class >> new [ ^ self error: 'cannot create new symbols' ]
Symbol class >> intern: aString [ ^ aString asSymbol ]
Symbol class >> with: a [ ^ (String with: a) asSymbol ]
Symbol class >> withAll: a [ ^ (String withAll: a) asSymbol ]
Symbol class >> empty [ ^ '' asSymbol ]
Symbol class >> fromRaw: aList [ ^ (String fromRaw: aList) asSymbol ]
Symbol >> isSymbol [ <rholang: 'ret!(true)'> ]
Symbol >> asSymbol [ ^ self ]
Symbol >> asMutator [ ^ (self asString , ':') asSymbol ]
Symbol >> value: anObject [ ^ anObject perform: self ]
Symbol >> value: anObject value: b [ ^ anObject perform: self with: b ]
Symbol >> cull: anObject [ ^ anObject perform: self ]
Symbol >> cull: anObject cull: b [ ^ self numArgs = 0 ifTrue: [ anObject perform: self ] ifFalse: [ anObject perform: self with: b ] ]
Symbol >> isUnary [ ^ self numArgs = 0 ]
Symbol >> isKeyword [ ^ self endsWith: ':' ]
Symbol >> isBinary [ ^ (self first isLetter or: [ self first = $_ ]) not ]
Symbol >> isDoIt [ ^ false ]
Symbol >> shallowCopy [ ^ self ]
Symbol >> at: index put: x [ ^ self error: 'symbols can not be modified.' ]
Symbol >> asUppercase [ ^ super asUppercase asSymbol ]
Symbol >> asLowercase [ ^ super asLowercase asSymbol ]
Symbol >> printString [ | s |
	s := self asString.
	^ (s notEmpty and: [ self isPlain: s ]) ifTrue: [ '#' , s ] ifFalse: [ '#' , s printString ]
]
Symbol >> isPlain: s [
	^ ((s first isLetter or: [ s first = $_ ]) and: [ s allSatisfy: [ :c | c isAlphaNumeric or: [ c = $: or: [ c = $_ ] ] ] ])
		or: [ s allSatisfy: [ :c | c isSpecial ] ]
]
Symbol >> asBlock [ ^ [ :x | x perform: self ] ]
