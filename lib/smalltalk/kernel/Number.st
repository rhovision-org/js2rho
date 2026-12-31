Class { #name : 'Magnitude', #superclass : 'Object', #category : 'Kernel-Numbers' }
Magnitude >> <= other [ ^ (other < self) not ]
Magnitude >> > other [ ^ other < self ]
Magnitude >> >= other [ ^ (self < other) not ]
Magnitude >> between: min and: max [ ^ self >= min and: [ self <= max ] ]
Magnitude >> min: other [ ^ self < other ifTrue: [ self ] ifFalse: [ other ] ]
Magnitude >> max: other [ ^ self > other ifTrue: [ self ] ifFalse: [ other ] ]
Magnitude >> min: a max: b [ ^ (self min: a) max: b ]

Class { #name : 'Association', #superclass : 'Magnitude', #instVars : [ 'key', 'value' ], #category : 'Collections-Support' }
Association class >> key: k value: v [ ^ self basicNew key: k value: v ]
Association >> key: k value: v [ key := k. value := v ]
Association >> key [ ^ key ]
Association >> key: k [ key := k ]
Association >> value [ ^ value ]
Association >> value: v [ value := v ]
Association >> = other [ ^ self species == other species and: [ key = other key and: [ value = other value ] ] ]
Association >> hash [ ^ key hash ]
Association >> < other [ ^ key < other key ]
Association >> isAssociation [ ^ true ]
Association >> printOn: aStream [ aStream print: key; nextPutAll: '->'; print: value ]

Class { #name : 'Number', #superclass : 'Magnitude', #category : 'Kernel-Numbers' }
Number class >> readFrom: aStringOrStream [ ^ NumberParser parse: aStringOrStream ]
Number >> isNumber [ <rholang: 'ret!(true)'> ]
Number >> isLiteral [ <rholang: 'ret!(true)'> ]
Number >> generality [ ^ self subclassResponsibility ]
Number >> coerceLike: other [
	^ other isFloat ifTrue: [ self asFloat ] ifFalse: [
	other isScaledDecimal ifTrue: [ self asScaledDecimal: other scale ] ifFalse: [
	other isFraction ifTrue: [ self asFraction ] ifFalse: [ self ] ] ]
]
Number >> negated [ ^ 0 - self ]
Number >> abs [ ^ self < 0 ifTrue: [ self negated ] ifFalse: [ self ] ]
Number >> negative [ ^ self < 0 ]
Number >> positive [ ^ self >= 0 ]
Number >> strictlyPositive [ ^ self > 0 ]
Number >> isZero [ ^ self = 0 ]
Number >> sign [ ^ self > 0 ifTrue: [ 1 ] ifFalse: [ self < 0 ifTrue: [ -1 ] ifFalse: [ 0 ] ] ]
Number >> squared [ ^ self * self ]
Number >> reciprocal [ ^ 1 / self ]
Number >> // other [ ^ (self / other) floor ]
Number >> \\ other [ ^ self - (self // other * other) ]
Number >> quo: other [ ^ (self / other) truncated ]
Number >> rem: other [ ^ self - ((self quo: other) * other) ]
Number >> rounded [ ^ (self + (self sign / 2)) truncated ]
Number >> roundTo: q [ ^ (self / q) rounded * q ]
Number >> truncateTo: q [ ^ (self quo: q) * q ]
Number >> roundUpTo: q [ ^ (self / q) ceiling * q ]
Number >> roundDownTo: q [ ^ (self / q) floor * q ]
Number >> ceiling [ | t | t := self truncated. ^ t < self ifTrue: [ t + 1 ] ifFalse: [ t ] ]
Number >> floor [ | t | t := self truncated. ^ t > self ifTrue: [ t - 1 ] ifFalse: [ t ] ]
Number >> fractionPart [ ^ self - self truncated ]
Number >> integerPart [ ^ self truncated ]
Number >> asInteger [ ^ self truncated ]
Number >> asNumber [ ^ self ]
Number >> isNaN [ ^ false ]
Number >> isInfinite [ ^ false ]
Number >> isFinite [ ^ true ]
Number >> even [ ^ self \\ 2 = 0 ]
Number >> odd [ ^ self even not ]
Number >> sqrt [ ^ self asFloat sqrt ]
Number >> raisedTo: n [
	n isInteger ifFalse: [ ^ self = 0 ifTrue: [ self ] ifFalse: [ (n * self ln) exp ] ].
	n < 0 ifTrue: [ ^ (self raisedTo: n negated) reciprocal ].
	^ self raisedToInteger: n
]
Number >> raisedToInteger: n [ | result base e |
	result := 1. base := self. e := n.
	[ e > 0 ] whileTrue: [
		e odd ifTrue: [ result := result * base ].
		e := e // 2.
		e > 0 ifTrue: [ base := base * base ] ].
	^ result
]
Number >> ** n [ ^ self raisedTo: n ]
Number >> to: stop [ ^ Interval from: self to: stop by: 1 ]
Number >> to: stop by: step [ ^ Interval from: self to: stop by: step ]
Number >> to: stop do: aBlock [ | i |
	i := self.
	[ i <= stop ] whileTrue: [ aBlock value: i. i := i + 1 ]
]
Number >> to: stop by: step do: aBlock [ | i |
	step = 0 ifTrue: [ ^ self error: 'step must be non-zero' ].
	i := self.
	step > 0
		ifTrue: [ [ i <= stop ] whileTrue: [ aBlock value: i. i := i + step ] ]
		ifFalse: [ [ i >= stop ] whileTrue: [ aBlock value: i. i := i + step ] ]
]
Number >> @ y [ ^ Point x: self y: y ]
Number >> asString [ ^ self printString ]
Number >> displayString [ ^ self printString ]
Number >> printOn: aStream [ aStream nextPutAll: self printString ]
Number >> storeOn: aStream [ aStream nextPutAll: self printString ]
"What an Integer sends to an argument that is no Integer. So a program without other numbers needs none of their classes."
Object >> adaptToInteger: n andSend: aSymbol [ ^ self adaptToNumber: n andSend: aSymbol ]
Number >> adaptToInteger: n andSend: aSymbol [ ^ (n coerceLike: self) perform: aSymbol with: self ]
Number >> zeroDivide [ ^ ZeroDivide new dividend: self; signal: 'division by zero' ]
Number >> asDuration [ ^ Duration seconds: self ]
Number >> seconds [ ^ Duration seconds: self ]
Number >> milliSeconds [ ^ Duration seconds: self / 1000 ]
Number >> second [ ^ Duration seconds: self ]
Number >> milliSecond [ ^ Duration milliSeconds: self ]
Number >> minute [ ^ Duration minutes: self ]
Number >> hour [ ^ Duration hours: self ]
Number >> hours [ ^ Duration hours: self ]
Number >> day [ ^ Duration days: self ]
Number >> days [ ^ Duration days: self ]
Number >> week [ ^ Duration days: self * 7 ]
Number >> weeks [ ^ Duration days: self * 7 ]
Number >> closeTo: other [ ^ self closeTo: other precision: 0.0001 ]
Number >> closeTo: other precision: p [ self = other ifTrue: [ ^ true ]. ^ (self - other) abs < ((self abs max: other abs) * p max: p) ]
Number >> minutes [ ^ Duration seconds: self * 60 ]

Class { #name : 'Integer', #superclass : 'Number', #category : 'Kernel-Numbers' }
Integer class >> readFrom: aStringOrStream [ ^ NumberParser parse: aStringOrStream ]
Integer >> isInteger [ <rholang: 'ret!(true)'> ]
Integer >> + n [
	<rholang: 'match (self, n) { (Int, Int) => { ret!(self + n) } (_, Int) => { $rt("norm")!(self + n, *ret) } (_, BigInt) => { $rt("norm")!(self + n, *ret) } _ => { $fail } }'>
	^ n adaptToInteger: self andSend: #+
]
Integer >> - n [
	<rholang: 'match (self, n) { (Int, Int) => { ret!(self - n) } (_, Int) => { $rt("norm")!(self - n, *ret) } (_, BigInt) => { $rt("norm")!(self - n, *ret) } _ => { $fail } }'>
	^ n adaptToInteger: self andSend: #-
]
Integer >> * n [
	<rholang: 'match (self, n) { (Int, Int) => { ret!(self * n) } (_, Int) => { $rt("norm")!(self * n, *ret) } (_, BigInt) => { $rt("norm")!(self * n, *ret) } _ => { $fail } }'>
	^ n adaptToInteger: self andSend: #*
]
Integer >> < n [
	<rholang: 'match n { Int => { ret!(self < n) } BigInt => { ret!(self < n) } _ => { $fail } }'>
	^ n adaptToInteger: self andSend: #<
]
Integer >> > n [
	<rholang: 'match n { Int => { ret!(self > n) } BigInt => { ret!(self > n) } _ => { $fail } }'>
	^ n adaptToInteger: self andSend: #>
]
Integer >> <= n [
	<rholang: 'match n { Int => { ret!(self <= n) } BigInt => { ret!(self <= n) } _ => { $fail } }'>
	^ n adaptToInteger: self andSend: #<=
]
Integer >> >= n [
	<rholang: 'match n { Int => { ret!(self >= n) } BigInt => { ret!(self >= n) } _ => { $fail } }'>
	^ n adaptToInteger: self andSend: #>=
]
Integer >> = n [
	<rholang: 'match n { (_, _) => { $fail } _ => { ret!(self == n) } }'>
	^ n isNumber and: [ (self coerceLike: n) = n ]
]
Integer >> hash [ <rholang: 'ret!(self)'> ]
Integer >> / n [
	<rholang: 'match n { 0 => { $send("zeroDivide")!(self, ctx, *ret) }
		Int \/ BigInt => { if (self % n == 0) { $rt("norm")!(self / n, *ret) } else { $send("rawFraction:")!(self, n, ctx, *ret) } } _ => { $fail } }'>
	^ n adaptToInteger: self andSend: #/
]
Integer >> rawFraction: n [ ^ (Fraction numerator: self denominator: n) reduced ]
Integer >> quo: n [
	<rholang: 'match (self, n) { (_, 0) => { $send("zeroDivide")!(self, ctx, *ret) } (Int, Int) => { ret!(self / n) } (_, Int) => { $rt("norm")!(self / n, *ret) } (_, BigInt) => { $rt("norm")!(self / n, *ret) } _ => { $fail } }'>
	^ n adaptToInteger: self andSend: #quo:
]
Integer >> rem: n [
	<rholang: 'match (self, n) { (_, 0) => { $send("zeroDivide")!(self, ctx, *ret) } (Int, Int) => { ret!(self % n) } (_, Int) => { $rt("norm")!(self % n, *ret) } (_, BigInt) => { $rt("norm")!(self % n, *ret) } _ => { $fail } }'>
	^ n adaptToInteger: self andSend: #rem:
]
Integer >> // n [
	<rholang: 'match (self, n) { (_, 0) => { $send("zeroDivide")!(self, ctx, *ret) }
		(Int, Int) => { if (self % n != 0 and (self < 0) != (n < 0)) { ret!(self / n - 1) } else { ret!(self / n) } }
		(_, Int) => { $rt("norm")!((self - ((self % n) + n) % n) / n, *ret) } (_, BigInt) => { $rt("norm")!((self - ((self % n) + n) % n) / n, *ret) } _ => { $fail } }'>
	^ n adaptToInteger: self andSend: #//
]
Integer >> \\ n [
	<rholang: 'match (self, n) { (_, 0) => { $send("zeroDivide")!(self, ctx, *ret) }
		(Int, Int) => { if (self % n != 0 and (self < 0) != (n < 0)) { ret!(self % n + n) } else { ret!(self % n) } }
		(_, Int) => { $rt("norm")!(((self % n) + n) % n, *ret) } (_, BigInt) => { $rt("norm")!(((self % n) + n) % n, *ret) } _ => { $fail } }'>
	^ n adaptToInteger: self andSend: #\\
]
Integer >> negated [ ^ 0 - self ]
Integer >> truncated [ ^ self ]
Integer >> rounded [ ^ self ]
Integer >> floor [ ^ self ]
Integer >> ceiling [ ^ self ]
Integer >> asInteger [ ^ self ]
Integer >> asFloat [ <rholang: '$rt("float")!(self, 0, *ret)'> ]
Integer >> asFraction [ ^ Fraction numerator: self denominator: 1 ]
Integer >> asScaledDecimal: scale [ ^ ScaledDecimal newFromNumber: self scale: scale ]
Integer >> numerator [ ^ self ]
Integer >> denominator [ ^ 1 ]
Integer >> even [ ^ self \\ 2 = 0 ]
Integer >> gcd: n [ <rholang: 'match n { Int => { $rt("gcd")!(self, n, *ret) } BigInt => { $rt("gcd")!(self, n, *ret) } _ => { $fail } }'> | a b t | a := self abs. b := n abs. [ b = 0 ] whileFalse: [ t := a rem: b. a := b. b := t ]. ^ a ]
Integer >> lcm: n [ ^ self = 0 ifTrue: [ 0 ] ifFalse: [ (self quo: (self gcd: n)) * n ] ]
Integer >> hashMultiply [ ^ self * 1664525 bitAnd: 268435455 ]
Integer >> factorial [ | r | self < 0 ifTrue: [ ^ self error: 'Not valid for negative integers' ]. r := 1. 2 to: self do: [ :i | r := r * i ]. ^ r ]
Integer >> isPrime [ | i | self < 2 ifTrue: [ ^ false ]. i := 2. [ i * i <= self ] whileTrue: [ self \\ i = 0 ifTrue: [ ^ false ]. i := i + 1 ]. ^ true ]
Integer >> sqrtFloor [ | x y |
	self < 2 ifTrue: [ ^ self ].
	x := self. y := 10 raisedToInteger: self printString size + 1 // 2.
	[ y < x ] whileTrue: [ x := y. y := (x + (self // x)) // 2 ].
	^ x
]
Integer >> bitAnd: n [ <rholang: '$rt("norm")!(self.bitAnd(n), *ret)'> ]
Integer >> bitOr: n [ <rholang: '$rt("norm")!(self.bitOr(n), *ret)'> ]
Integer >> bitXor: n [ <rholang: '$rt("norm")!(self.bitXor(n), *ret)'> ]
Integer >> & n [ ^ self bitAnd: n ]
Integer >> | n [ ^ self bitOr: n ]
Integer >> bitInvert [ ^ -1 - self ]
Integer >> bitShift: n [ <rholang: 'if (n >= 0) { $rt("norm")!(self.shiftLeft(n), *ret) } else { $rt("norm")!(self.shiftRight(0 - n), *ret) }'> ]
Integer >> << n [ ^ self bitShift: n ]
Integer >> >> n [ ^ self bitShift: 0 - n ]
Integer >> bitAt: i [ ^ (self bitShift: 1 - i) bitAnd: 1 ]
Integer >> highBit [ | n v | n := 0. v := self. [ v > 0 ] whileTrue: [ n := n + 1. v := v bitShift: -1 ]. ^ n ]
Integer >> bitCount [ | n v | n := 0. v := self. [ v > 0 ] whileTrue: [ n := n + (v bitAnd: 1). v := v bitShift: -1 ]. ^ n ]
Integer >> timesRepeat: aBlock [ 1 to: self do: [ :i | aBlock value ] ]
Integer >> asCharacter [ ^ Character value: self ]
Integer >> printString [ <rholang: 'ret!(self.toString())'> ]
Integer >> printString: base [ ^ self printStringBase: base ]
Integer >> printStringBase: base [ | n digits |
	self = 0 ifTrue: [ ^ '0' ].
	n := self abs. digits := ''.
	[ n > 0 ] whileTrue: [ digits := (String with: (Character digitValue: n \\ base)) , digits. n := n // base ].
	^ self < 0 ifTrue: [ '-' , digits ] ifFalse: [ digits ]
]
Integer >> printStringRadix: base [ ^ base printString , 'r' , (self printStringBase: base) ]
Integer >> radix: base [ ^ self printStringBase: base ]
Integer >> hex [ ^ '16r' , (self printStringBase: 16) ]
Integer >> printStringHex [ ^ self printStringBase: 16 ]
Integer >> printOn: aStream base: base [ aStream nextPutAll: (self printStringBase: base) ]
Integer >> printOn: aStream base: base length: n padded: zeros [ aStream nextPutAll: ((self printStringBase: base) padLeftTo: n with: (zeros ifTrue: [ $0 ] ifFalse: [ $  ])) ]
Integer >> storeOn: aStream base: base [ aStream nextPutAll: (self printStringRadix: base) ]
Integer >> printPaddedWith: aCharacter to: n [ ^ self printString padLeftTo: n with: aCharacter ]
Integer >> printPaddedWith: aCharacter to: n base: base [ ^ (self printStringBase: base) padLeftTo: n with: aCharacter ]
Integer >> printString: base length: n padded: zeros [ ^ (self printStringBase: base) padLeftTo: n with: (zeros ifTrue: [ $0 ] ifFalse: [ $  ]) ]
Integer >> asWords [ ^ self printString ]
Integer >> numberOfDigits [ ^ self abs printString size ]

Class { #name : 'SmallInteger', #superclass : 'Integer', #category : 'Kernel-Numbers' }
SmallInteger class >> maxVal [ ^ 1152921504606846975 ]
SmallInteger class >> minVal [ ^ -1152921504606846976 ]
Class { #name : 'LargePositiveInteger', #superclass : 'Integer', #category : 'Kernel-Numbers' }
LargePositiveInteger >> hash [ ^ self \\ 1073741789 ]
Class { #name : 'LargeNegativeInteger', #superclass : 'Integer', #category : 'Kernel-Numbers' }

"The payload of a Fraction is (numerator, denominator)."
Class { #name : 'Fraction', #superclass : 'Number', #category : 'Kernel-Numbers' }
Fraction class >> numerator: n denominator: d [ <rholang: 'ret!(("Fraction", (n, d)))'> ]
Fraction >> numerator [ <rholang: 'match self { (_, (n, _)) => { ret!(n) } }'> ]
Fraction >> denominator [ <rholang: 'match self { (_, (_, d)) => { ret!(d) } }'> ]
Fraction >> isFraction [ ^ true ]
Fraction >> asFraction [ ^ self ]
Fraction >> asFloat [ ^ self numerator asFloat / self denominator asFloat ]
Fraction >> asScaledDecimal: scale [ ^ ScaledDecimal newFromNumber: self scale: scale ]
Fraction >> reduced [ | g n d |
	g := self numerator gcd: self denominator.
	self denominator < 0 ifTrue: [ g := g negated ].
	n := self numerator quo: g. d := self denominator quo: g.
	^ d = 1 ifTrue: [ n ] ifFalse: [ Fraction numerator: n denominator: d ]
]
Fraction >> + n [
	n isInteger ifTrue: [ ^ Fraction numerator: self numerator + (n * self denominator) denominator: self denominator ].
	n isFraction ifFalse: [ ^ (self coerceLike: n) + n ].
	^ (Fraction numerator: self numerator * n denominator + (n numerator * self denominator) denominator: self denominator * n denominator) reduced
]
Fraction >> - n [ ^ self + n negated ]
Fraction >> negated [ ^ Fraction numerator: self numerator negated denominator: self denominator ]
Fraction >> * n [
	n isInteger ifTrue: [ ^ (Fraction numerator: self numerator * n denominator: self denominator) reduced ].
	n isFraction ifFalse: [ ^ (self coerceLike: n) * n ].
	^ (Fraction numerator: self numerator * n numerator denominator: self denominator * n denominator) reduced
]
Fraction >> / n [
	(n isInteger or: [ n isFraction ]) ifFalse: [ ^ (self coerceLike: n) / n ].
	n = 0 ifTrue: [ ^ self zeroDivide ].
	^ (Fraction numerator: self numerator * n denominator denominator: self denominator * n numerator) reduced
]
Fraction >> < n [
	(n isInteger or: [ n isFraction ]) ifFalse: [ ^ (self coerceLike: n) < n ].
	^ self numerator * n denominator < (n numerator * self denominator)
]
Fraction >> = n [
	n isNumber ifFalse: [ ^ false ].
	n isInteger ifTrue: [ ^ self denominator = 1 and: [ self numerator = n ] ].
	n isFraction ifFalse: [ ^ (self coerceLike: n) = n ].
	^ self numerator = n numerator and: [ self denominator = n denominator ]
]
Fraction >> hash [ ^ self numerator hash bitXor: self denominator hash ]
Fraction >> truncated [ ^ self numerator quo: self denominator ]
Fraction >> reciprocal [ ^ (Fraction numerator: self denominator denominator: self numerator) reduced ]
Fraction >> raisedToInteger: n [ ^ (Fraction numerator: (self numerator raisedToInteger: n) denominator: (self denominator raisedToInteger: n)) reduced ]
Fraction >> printString [ ^ '(' , self numerator printString , '/' , self denominator printString , ')' ]

"Rholang has no fractional numbers. A Float here is a decimal: (mantissa, exponent), 17 digits."
Class { #name : 'Float', #superclass : 'Number', #category : 'Kernel-Numbers' }
Float class >> mantissa: m exponent: e [ <rholang: '$rt("float")!(m, e, *ret)'> ]
Float class >> pi [ ^ 3.1415926535897932 ]
Float class >> e [ ^ 2.7182818284590452 ]
Float class >> nan [ <rholang: 'ret!(("Float", ("nan", 0)))'> ]
Float class >> infinity [ <rholang: 'ret!(("Float", ("inf", 0)))'> ]
Float class >> negativeInfinity [ <rholang: 'ret!(("Float", ("-inf", 0)))'> ]
Float class >> readFrom: aStringOrStream [ ^ (NumberParser parse: aStringOrStream) asFloat ]
Float >> isFloat [ <rholang: 'ret!(true)'> ]
Float >> isNaN [ <rholang: 'match self { (_, ("nan", _)) => { ret!(true) } _ => { ret!(false) } }'> ]
Float >> isInfinite [ <rholang: 'match self { (_, ("inf", _)) => { ret!(true) } (_, ("-inf", _)) => { ret!(true) } _ => { ret!(false) } }'> ]
Float >> isFinite [ <rholang: 'match self { (_, (String, _)) => { ret!(false) } _ => { ret!(true) } }'> ]
Float >> mantissa [ <rholang: 'match self { (_, (m, _)) => { ret!(m) } }'> ]
Float >> exponent10 [ <rholang: 'match self { (_, (_, e)) => { ret!(e) } }'> ]
Float >> asFloat [ ^ self ]
Float >> asFraction [ | e | e := self exponent10. ^ e >= 0 ifTrue: [ self mantissa * (10 raisedToInteger: e) ] ifFalse: [ (Fraction numerator: self mantissa denominator: (10 raisedToInteger: 0 - e)) reduced ] ]
Float >> asExactFraction [ ^ self asFraction ]
Float >> asTrueFraction [ ^ self asFraction ]
Float >> asScaledDecimal: scale [ ^ ScaledDecimal newFromNumber: self asFraction scale: scale ]
Float >> + n [
	<rholang: 'match (self, n) { ((_, (Int, _)), ("Float", (Int, _))) => { new a in { $rt("align")!(self, n, *a) | for (@(x, y, e) <- a) { $rt("float")!(x + y, e, *ret) } } } _ => { $fail } }'>
	n isFloat ifFalse: [ ^ self + n asFloat ].
	self isFinite ifTrue: [ ^ n ].
	^ (n isFinite or: [ self = n ]) ifTrue: [ self ] ifFalse: [ Float nan ]
]
Float >> - n [
	<rholang: 'match (self, n) { ((_, (Int, _)), ("Float", (Int, _))) => { new a in { $rt("align")!(self, n, *a) | for (@(x, y, e) <- a) { $rt("float")!(x - y, e, *ret) } } } _ => { $fail } }'>
	^ self + n asFloat negated
]
Float >> * n [
	<rholang: 'match (self, n) { ((_, (Int /\ x, e)), ("Float", (Int /\ y, f))) => { $rt("float")!(x * y, e + f, *ret) } _ => { $fail } }'>
	n isFloat ifFalse: [ ^ self * n asFloat ].
	^ self productSpecial: n rank
]
Float >> / n [
	<rholang: 'match (self, n) { (_, ("Float", (0, _))) => { $fail } ((_, (Int /\ x, e)), ("Float", (Int /\ y, f))) => { $rt("float")!(x * 1000000000000000000.toBigInt() * 1000000000000000000 / y, e - f - 36, *ret) } _ => { $fail } }'>
	n = 0 ifTrue: [ ^ self zeroDivide ].
	n isFloat ifFalse: [ ^ self / n asFloat ].
	self isFinite ifTrue: [ ^ n isNaN ifTrue: [ n ] ifFalse: [ 0.0 ] ].
	^ n isFinite ifTrue: [ self productSpecial: n rank ] ifFalse: [ Float nan ]
]
"What `*` answers when a factor is infinite or not a number. A rank has the sign of its number, and is nil for nan."
Float >> productSpecial: aRank [ | sign |
	(self rank isNil or: [ aRank isNil ]) ifTrue: [ ^ Float nan ].
	sign := self rank * aRank.
	^ sign = 0 ifTrue: [ Float nan ] ifFalse: [ sign > 0 ifTrue: [ Float infinity ] ifFalse: [ Float negativeInfinity ] ]
]
Float >> rank [ <rholang: 'match self { (_, ("inf", _)) => { ret!(2) } (_, ("-inf", _)) => { ret!(-2) } (_, ("nan", _)) => { ret!(Nil) }
	(_, (m, _)) => { if (m > 0) { ret!(1) } else { if (m < 0) { ret!(-1) } else { ret!(0) } } } }'> ]
Float >> < n [
	<rholang: 'match (self, n) { ((_, (Int, _)), ("Float", (Int, _))) => { new a in { $rt("align")!(self, n, *a) | for (@(x, y, _) <- a) { ret!(x < y) } } } _ => { $fail } }'>
	n isFloat ifFalse: [ ^ self < n asFloat ].
	^ self rank notNil and: [ n rank notNil and: [ self rank < n rank ] ]
]
Float >> = n [
	<rholang: 'match n { ("Float", _) => { ret!(self == n and self != ("Float", ("nan", 0))) } _ => { $fail } }'>
	^ n isNumber and: [ self = n asFloat ]
]
Float >> hash [ ^ self mantissa hash bitXor: self exponent10 ]
Float >> negated [
	<rholang: 'match self { (_, ("inf", _)) => { ret!(("Float", ("-inf", 0))) } (_, ("-inf", _)) => { ret!(("Float", ("inf", 0))) } (_, ("nan", _)) => { ret!(self) } (_, (m, e)) => { ret!(("Float", (0 - m, e))) } }'>
]
Float >> truncated [ | e | e := self exponent10. ^ e >= 0 ifTrue: [ self mantissa * (10 raisedToInteger: e) ] ifFalse: [ self mantissa quo: (10 raisedToInteger: 0 - e) ] ]
Float >> sqrt [ | m e |
	self < 0 ifTrue: [ ^ DomainError new signal: 'sqrt undefined for number less than zero.' ].
	m := self mantissa * (10 raisedToInteger: 36). e := self exponent10 - 36.
	e odd ifTrue: [ m := m * 10. e := e - 1 ].
	^ Float mantissa: m sqrtFloor exponent: e // 2
]
Float >> roundTo: q [ ^ (self / q) rounded * q ]
Float >> round: n [ | p | p := 10 raisedTo: n. ^ ((self * p) rounded / p) asFloat ]
Float >> printString [ | digits e point |
	self isNaN ifTrue: [ ^ 'Float nan' ].
	self isInfinite ifTrue: [ ^ self mantissa = 'inf' ifTrue: [ 'Float infinity' ] ifFalse: [ 'Float infinity negated' ] ].
	self mantissa < 0 ifTrue: [ ^ '-' , self negated printString ].
	digits := self mantissa printString. e := self exponent10. point := digits size + e.
	(point > 16 or: [ point < -3 ]) ifTrue: [
		^ (digits first: 1) , '.' , (digits size > 1 ifTrue: [ digits allButFirst ] ifFalse: [ '0' ]) , 'e' , (point - 1) printString ].
	e >= 0 ifTrue: [ ^ digits , (String new: e withAll: $0) , '.0' ].
	point <= 0 ifTrue: [ ^ '0.' , (String new: 0 - point withAll: $0) , digits ].
	^ (digits first: point) , '.' , (digits allButFirst: point)
]
Float >> printShowingDecimalPlaces: n [ ^ (self asFraction asScaledDecimal: n) printStringNoSuffix ]
Class { #name : 'NumberParser', #superclass : 'Object', #category : 'Kernel-Numbers' }
NumberParser class >> parse: aStringOrStream [ | s neg n frac scale exp eneg |
	s := aStringOrStream isString ifTrue: [ aStringOrStream readStream ] ifFalse: [ aStringOrStream ].
	neg := s peekFor: $-.
	(s atEnd or: [ s peek isDigit not ]) ifTrue: [ ^ self error: 'Reading a number failed: a digit was expected' ].
	n := 0.
	[ s atEnd not and: [ s peek isDigit ] ] whileTrue: [ n := n * 10 + s next digitValue ].
	frac := false. scale := 0.
	(s peek = $. and: [ s skip: 1. (s atEnd not and: [ s peek isDigit ]) or: [ s skip: -1. false ] ]) ifTrue: [
		frac := true.
		[ s atEnd not and: [ s peek isDigit ] ] whileTrue: [ n := n * 10 + s next digitValue. scale := scale + 1 ] ].
	neg ifTrue: [ n := n negated ].
	exp := 0.
	(s peekFor: $e) ifTrue: [
		eneg := s peekFor: $-.
		[ s atEnd not and: [ s peek isDigit ] ] whileTrue: [ exp := exp * 10 + s next digitValue ].
		eneg ifTrue: [ exp := exp negated ] ].
	(frac or: [ exp < 0 ]) ifTrue: [ ^ Float mantissa: n exponent: exp - scale ].
	^ n * (10 raisedToInteger: exp)
]

"The payload of a ScaledDecimal is (numerator, denominator, scale)."
Class { #name : 'ScaledDecimal', #superclass : 'Number', #category : 'Kernel-Numbers' }
ScaledDecimal class >> newFromNumber: x scale: s [ | f | f := x asFraction. ^ self numerator: f numerator denominator: f denominator scale: s ]
ScaledDecimal class >> numerator: n denominator: d scale: s [ <rholang: 'ret!(("ScaledDecimal", (n, d, s)))'> ]
ScaledDecimal >> numerator [ <rholang: 'match self { (_, (n, _, _)) => { ret!(n) } }'> ]
ScaledDecimal >> denominator [ <rholang: 'match self { (_, (_, d, _)) => { ret!(d) } }'> ]
ScaledDecimal >> scale [ <rholang: 'match self { (_, (_, _, s)) => { ret!(s) } }'> ]
ScaledDecimal >> isScaledDecimal [ ^ true ]
ScaledDecimal >> asFraction [ ^ (Fraction numerator: self numerator denominator: self denominator) reduced asFraction ]
ScaledDecimal >> asFloat [ ^ self numerator asFloat / self denominator asFloat ]
ScaledDecimal >> asScaledDecimal: s [ ^ ScaledDecimal numerator: self numerator denominator: self denominator scale: s ]
ScaledDecimal >> lift: x with: n [ ^ ScaledDecimal newFromNumber: x scale: (n isScaledDecimal ifTrue: [ self scale max: n scale ] ifFalse: [ self scale ]) ]
ScaledDecimal >> + n [ ^ n isFloat ifTrue: [ self asFloat + n ] ifFalse: [ self lift: self asFraction + n asFraction with: n ] ]
ScaledDecimal >> - n [ ^ n isFloat ifTrue: [ self asFloat - n ] ifFalse: [ self lift: self asFraction - n asFraction with: n ] ]
ScaledDecimal >> * n [ ^ n isFloat ifTrue: [ self asFloat * n ] ifFalse: [ self lift: self asFraction * n asFraction with: n ] ]
ScaledDecimal >> / n [ ^ n isFloat ifTrue: [ self asFloat / n ] ifFalse: [ self lift: self asFraction / n asFraction with: n ] ]
ScaledDecimal >> < n [ ^ n isFloat ifTrue: [ self asFloat < n ] ifFalse: [ self asFraction < n asFraction ] ]
ScaledDecimal >> = n [ ^ n isNumber and: [ n isFloat ifTrue: [ self asFloat = n ] ifFalse: [ self asFraction = n asFraction ] ] ]
ScaledDecimal >> hash [ ^ self asFraction hash ]
ScaledDecimal >> negated [ ^ ScaledDecimal numerator: self numerator negated denominator: self denominator scale: self scale ]
ScaledDecimal >> truncated [ ^ self numerator quo: self denominator ]
ScaledDecimal >> printStringNoSuffix [ | n s |
	n := (self asFraction abs * (10 raisedToInteger: self scale)) rounded printString.
	s := n padLeftTo: self scale + 1 with: $0.
	s := self scale = 0 ifTrue: [ s ] ifFalse: [ (s allButLast: self scale) , '.' , (s last: self scale) ].
	^ self numerator < 0 ifTrue: [ '-' , s ] ifFalse: [ s ]
]
ScaledDecimal >> printString [ ^ self printStringNoSuffix , 's' , self scale printString ]

Class { #name : 'Point', #superclass : 'Object', #instVars : [ 'x', 'y' ], #category : 'Kernel-BasicObjects' }
Point class >> x: ax y: ay [ ^ self basicNew setX: ax setY: ay ]
Point >> setX: ax setY: ay [ x := ax. y := ay ]
Point >> x [ ^ x ]
Point >> y [ ^ y ]
Point >> isPoint [ ^ true ]
Point >> = other [ ^ other isPoint and: [ x = other x and: [ y = other y ] ] ]
Point >> hash [ ^ x hash * 31 + y hash ]
Point >> + p [ | q | q := p isPoint ifTrue: [ p ] ifFalse: [ p @ p ]. ^ x + q x @ (y + q y) ]
Point >> - p [ | q | q := p isPoint ifTrue: [ p ] ifFalse: [ p @ p ]. ^ x - q x @ (y - q y) ]
Point >> * p [ | q | q := p isPoint ifTrue: [ p ] ifFalse: [ p @ p ]. ^ x * q x @ (y * q y) ]
Point >> < p [ ^ x < p x and: [ y < p y ] ]
Point >> printOn: aStream [ aStream nextPut: $(; print: x; nextPut: $@; print: y; nextPut: $) ]

Class { #name : 'Rectangle', #superclass : 'Object', #instVars : [ 'origin', 'corner' ], #category : 'Kernel-BasicObjects' }
Rectangle class >> origin: o corner: c [ ^ self basicNew setOrigin: o corner: c ]
Rectangle class >> origin: o extent: e [ ^ self basicNew setOrigin: o corner: o + e ]
Rectangle class >> left: l right: r top: t bottom: b [ ^ self origin: l @ t corner: r @ b ]
Rectangle >> setOrigin: o corner: c [ origin := o. corner := c ]
Rectangle >> origin [ ^ origin ]
Rectangle >> corner [ ^ corner ]
Rectangle >> extent [ ^ corner - origin ]
Rectangle >> width [ ^ corner x - origin x ]
Rectangle >> height [ ^ corner y - origin y ]
Rectangle >> area [ ^ self width * self height ]
Rectangle >> left [ ^ origin x ]
Rectangle >> top [ ^ origin y ]
Rectangle >> right [ ^ corner x ]
Rectangle >> bottom [ ^ corner y ]
Rectangle >> center [ ^ (origin x + corner x // 2) @ (origin y + corner y // 2) ]
Rectangle >> containsPoint: p [ ^ origin <= p and: [ p < corner ] ]
Rectangle >> containsRect: r [ ^ origin <= r origin and: [ r corner <= corner ] ]
Rectangle >> intersects: r [ | o c | o := origin max: r origin. c := corner min: r corner. ^ o < c ]
Rectangle >> intersect: r [ ^ self class origin: (origin max: r origin) corner: (corner min: r corner) ]
Rectangle >> merge: r [ ^ self class origin: (origin min: r origin) corner: (corner max: r corner) ]
Rectangle >> = other [ ^ self species == other species and: [ origin = other origin and: [ corner = other corner ] ] ]
Rectangle >> hash [ ^ origin hash * 31 + corner hash ]
Rectangle >> printOn: aStream [ aStream print: origin; nextPutAll: ' corner: '; print: corner ]
Point >> extent: e [ ^ Rectangle origin: self extent: e ]
Point >> corner: c [ ^ Rectangle origin: self corner: c ]
Point >> <= p [ ^ x <= p x and: [ y <= p y ] ]
Point >> > p [ ^ x > p x and: [ y > p y ] ]
Point >> >= p [ ^ x >= p x and: [ y >= p y ] ]
Point >> // p [ | q | q := p isPoint ifTrue: [ p ] ifFalse: [ p @ p ]. ^ x // q x @ (y // q y) ]
Point >> / p [ | q | q := p isPoint ifTrue: [ p ] ifFalse: [ p @ p ]. ^ x / q x @ (y / q y) ]
Point >> negated [ ^ x negated @ y negated ]
Point >> abs [ ^ x abs @ y abs ]
Point >> min: p [ ^ (x min: p x) @ (y min: p y) ]
Point >> max: p [ ^ (x max: p x) @ (y max: p y) ]
Point >> transposed [ ^ y @ x ]
Float class >> emax [ ^ 1023 ]
Float class >> emin [ ^ -1022 ]
Integer >> asCharacterDigit [ ^ Character digitValue: self ]
Integer >> digitAt: i base: base [ ^ self // (base raisedTo: i - 1) \\ base ]
Integer >> printOn: aStream base: base nDigits: n [ aStream nextPutAll: (self printPaddedWith: $0 to: n base: base) ]
Integer >> isPerfectSquare [ ^ self >= 0 and: [ self sqrtFloor squared = self ] ]

"Transcendental functions, computed with integers scaled by 10 ** 24 and rounded to 17 digits."
Class { #name : 'FixedPoint', #superclass : 'Object', #category : 'Kernel-Numbers' }
FixedPoint class >> one [ ^ 1000000000000000000000000 ]
FixedPoint class >> ln2 [ ^ 693147180559945309417232 ]
FixedPoint class >> ln10 [ ^ 2302585092994045684017991 ]
FixedPoint class >> pi [ ^ 3141592653589793238462643 ]
FixedPoint class >> from: aFloat [ | e |
	e := aFloat exponent10 + 24.
	^ e >= 0 ifTrue: [ aFloat mantissa * (10 raisedToInteger: e) ] ifFalse: [ aFloat mantissa // (10 raisedToInteger: e negated) ]
]
FixedPoint class >> toFloat: n [ ^ Float mantissa: n exponent: -24 ]
FixedPoint class >> ln: aFloat [ | digits x k |
	digits := aFloat mantissa printString size - 1.
	x := aFloat mantissa * self one // (10 raisedToInteger: digits).
	k := 0.
	[ x >= (self one * 2) ] whileTrue: [ x := x // 2. k := k + 1 ].
	^ self toFloat: 2 * (self arcTanh: x - self one * self one // (x + self one)) + (k * self ln2) + ((aFloat exponent10 + digits) * self ln10)
]
FixedPoint class >> arcTanh: y [ | square term sum i |
	square := y * y // self one. term := y. sum := 0. i := 1.
	[ term = 0 ] whileFalse: [ sum := sum + (term quo: i). term := term * square quo: self one. i := i + 2 ].
	^ sum
]
FixedPoint class >> exp: aFloat [ | x n r term sum i |
	x := self from: aFloat.
	n := x // self ln2. r := x \\ self ln2.
	term := self one. sum := 0. i := 1.
	[ term = 0 ] whileFalse: [ sum := sum + term. term := term * r // (self one * i). i := i + 1 ].
	^ n >= 0 ifTrue: [ self toFloat: sum * (2 raisedToInteger: n) ] ifFalse: [ (sum / (self one * (2 raisedToInteger: n negated))) asFloat ]
]
FixedPoint class >> sin: aFloat [ | x |
	x := (self from: aFloat) + self pi \\ (2 * self pi) - self pi.
	^ self toFloat: (self series: x from: x at: 1)
]
FixedPoint class >> cos: aFloat [ | x |
	x := (self from: aFloat) + self pi \\ (2 * self pi) - self pi.
	^ self toFloat: (self series: x from: self one at: 0)
]
FixedPoint class >> series: x from: first at: start [ | square term sum i |
	square := x * x // self one. term := first. sum := 0. i := start.
	[ term = 0 ] whileFalse: [ sum := sum + term. term := (term * square quo: self one * (i + 1) * (i + 2)) negated. i := i + 2 ].
	^ sum
]
"Halve the angle twice, then sum the series."
FixedPoint class >> arcTan: aFloat [ | y square term sum i |
	y := aFloat. 2 timesRepeat: [ y := y / (1 + (1 + (y * y)) sqrt) ].
	y := self from: y. square := y * y // self one. term := y. sum := 0. i := 1.
	[ term = 0 ] whileFalse: [ sum := sum + (term quo: i). term := (term * square quo: self one) negated. i := i + 2 ].
	^ self toFloat: sum * 4
]
Number >> ln [ ^ self > 0 ifTrue: [ FixedPoint ln: self asFloat ] ifFalse: [ DomainError signal: 'ln is only defined for x > 0' ] ]
Number >> log [ ^ self ln / FixedPoint ln10Float ]
Number >> floorLog: base [ ^ (self log: base) floor ]
Number >> log: base [ ^ self ln / base ln ]
Number >> exp [ ^ FixedPoint exp: self asFloat ]
Number >> sin [ ^ FixedPoint sin: self asFloat ]
Number >> cos [ ^ FixedPoint cos: self asFloat ]
Number >> tan [ ^ self sin / self cos ]
Number >> arcTan [ ^ FixedPoint arcTan: self asFloat ]
Number >> degreesToRadians [ ^ self * Float pi / 180 ]
Number >> radiansToDegrees [ ^ self * 180 / Float pi ]
FixedPoint class >> ln10Float [ ^ self toFloat: self ln10 ]
Float class >> zero [ ^ 0.0 ]
Float class >> one [ ^ 1.0 ]
Float class >> negativeZero [ ^ 0.0 ]
Float class >> fmax [ ^ 1.7976931348623157e308 ]
Float class >> epsilon [ ^ 2.220446049250313e-16 ]
Float class >> halfPi [ ^ self pi / 2 ]
Float class >> twoPi [ ^ self pi * 2 ]
