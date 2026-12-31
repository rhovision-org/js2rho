"Time. Everything is arithmetic on seconds, except `now`, which is the time of the block."

Class { #name : 'Duration', #superclass : 'Magnitude', #instVars : [ 'seconds' ], #category : 'Kernel-Chronology' }
Duration class >> seconds: n [ ^ self basicNew setSeconds: n ]
Duration class >> milliSeconds: n [ ^ self seconds: n / 1000 ]
Duration class >> milliseconds: n [ ^ self seconds: n / 1000 ]
Duration class >> nanoSeconds: n [ ^ self seconds: n / 1000000000 ]
Duration class >> minutes: n [ ^ self seconds: n * 60 ]
Duration class >> hours: n [ ^ self seconds: n * 3600 ]
Duration class >> days: n [ ^ self seconds: n * 86400 ]
Duration class >> weeks: n [ ^ self seconds: n * 604800 ]
Duration class >> days: d hours: h minutes: m seconds: s [ ^ self seconds: ((d * 24 + h) * 60 + m) * 60 + s ]
Duration class >> hours: h minutes: m seconds: s [ ^ self days: 0 hours: h minutes: m seconds: s ]
Duration class >> zero [ ^ self seconds: 0 ]
Duration >> setSeconds: n [ seconds := n ]
Duration >> asDuration [ ^ self ]
Duration >> asSeconds [ ^ seconds truncated ]
Duration >> totalSeconds [ ^ seconds ]
Duration >> asMilliSeconds [ ^ (seconds * 1000) truncated ]
Duration >> asMilliseconds [ ^ self asMilliSeconds ]
Duration >> asNanoSeconds [ ^ (seconds * 1000000000) truncated ]
Duration >> asMinutes [ ^ seconds quo: 60 ]
Duration >> asHours [ ^ seconds quo: 3600 ]
Duration >> asDays [ ^ seconds quo: 86400 ]
Duration >> days [ ^ seconds quo: 86400 ]
Duration >> hours [ ^ (seconds rem: 86400) quo: 3600 ]
Duration >> minutes [ ^ (seconds rem: 3600) quo: 60 ]
Duration >> seconds [ ^ (seconds rem: 60) truncated ]
Duration >> nanoSecond [ ^ ((seconds rem: 1) * 1000000000) truncated ]
Duration >> + d [ ^ Duration seconds: seconds + d asDuration totalSeconds ]
Duration >> - d [ ^ Duration seconds: seconds - d asDuration totalSeconds ]
Duration >> * n [ ^ Duration seconds: seconds * n ]
Duration >> / n [ ^ n isNumber ifTrue: [ Duration seconds: seconds / n ] ifFalse: [ seconds / n asDuration totalSeconds ] ]
Duration >> // n [ ^ n isNumber ifTrue: [ Duration seconds: seconds // n ] ifFalse: [ seconds // n asDuration totalSeconds ] ]
Duration >> \\ d [ ^ Duration seconds: seconds \\ d asDuration totalSeconds ]
Duration >> abs [ ^ Duration seconds: seconds abs ]
Duration >> negated [ ^ Duration seconds: seconds negated ]
Duration >> negative [ ^ seconds < 0 ]
Duration >> positive [ ^ seconds >= 0 ]
Duration >> isZero [ ^ seconds = 0 ]
Duration >> = d [ ^ self class == d class and: [ seconds = d totalSeconds ] ]
Duration >> hash [ ^ seconds hash ]
Duration >> < d [ ^ seconds < d asDuration totalSeconds ]
Duration >> asDelay [ ^ Delay forMilliseconds: self asMilliSeconds ]
Duration >> wait [ self asDelay wait ]
Duration >> printOn: aStream [ | n |
	self negative ifTrue: [ aStream nextPut: $- ].
	aStream print: self days abs; nextPut: $:;
		nextPutAll: (self hours abs printPaddedWith: $0 to: 2); nextPut: $:;
		nextPutAll: (self minutes abs printPaddedWith: $0 to: 2); nextPut: $:;
		nextPutAll: (self seconds abs printPaddedWith: $0 to: 2).
	n := self nanoSecond abs.
	n = 0 ifFalse: [ aStream nextPut: $.; nextPutAll: (n printPaddedWith: $0 to: 9) ]
]

"A date is the number of days since 1 January 1970."
Class { #name : 'Date', #superclass : 'Magnitude', #instVars : [ 'day' ], #category : 'Kernel-Chronology' }
Date class >> daysSinceEpoch: n [ ^ self basicNew setDay: n ]
Date class >> year: y month: m day: d [ | month yy era yoe mp doy |
	month := m isInteger ifTrue: [ m ] ifFalse: [ self indexOfMonth: m ].
	((month between: 1 and: 12) and: [ d between: 1 and: (self daysInMonth: month forYear: y) ]) ifFalse: [ ^ self error: 'argument out of bounds' ].
	yy := month <= 2 ifTrue: [ y - 1 ] ifFalse: [ y ].
	era := yy // 400.
	yoe := yy \\ 400.
	mp := (month + 9) \\ 12.
	doy := (153 * mp + 2) // 5 + d - 1.
	^ self daysSinceEpoch: era * 146097 + (yoe * 365) + (yoe // 4) - (yoe // 100) + doy - 719468
]
Date class >> newDay: d month: m year: y [ ^ self year: y month: m day: d ]
Date class >> year: y day: n [ ^ self daysSinceEpoch: (self year: y month: 1 day: 1) daysSinceEpoch + n - 1 ]
Date class >> today [ ^ DateAndTime now asDate ]
Date class >> current [ ^ self today ]
Date class >> tomorrow [ ^ self today addDays: 1 ]
Date class >> yesterday [ ^ self today addDays: -1 ]
Date class >> monthNames [ ^ #('January' 'February' 'March' 'April' 'May' 'June' 'July' 'August' 'September' 'October' 'November' 'December') ]
Date class >> dayNames [ ^ #('Sunday' 'Monday' 'Tuesday' 'Wednesday' 'Thursday' 'Friday' 'Saturday') ]
Date class >> nameOfMonth: i [ ^ (self monthNames at: i) asSymbol ]
Date class >> nameOfDay: i [ ^ (self dayNames at: i) asSymbol ]
Date class >> indexOfMonth: aName [ | n |
	n := aName asString asLowercase.
	self monthNames doWithIndex: [ :each :i | (n size >= 3 and: [ each asLowercase beginsWith: n ]) ifTrue: [ ^ i ] ].
	^ self error: aName asString , ' is not a recognized month name'
]
Date class >> isLeapYear: y [ ^ y \\ 4 = 0 and: [ y \\ 100 ~= 0 or: [ y \\ 400 = 0 ] ] ]
Date class >> daysInMonth: m forYear: y [ ^ (m = 2 and: [ self isLeapYear: y ]) ifTrue: [ 29 ] ifFalse: [ #(31 28 31 30 31 30 31 31 30 31 30 31) at: m ] ]
Date class >> fromString: aString [ ^ self readFrom: aString readStream ]
"yyyy-mm-dd, 8 June 2012, June 8 2012, 6/8/2012 (month first)"
Date class >> readFrom: aStream [ | parts numbers name |
	parts := OrderedCollection new.
	[ aStream atEnd not and: [ parts size < 3 ] ] whileTrue: [
		aStream peek isDigit
			ifTrue: [ parts add: (self digitsFrom: aStream) ]
			ifFalse: [ aStream peek isLetter
				ifTrue: [ parts add: (self lettersFrom: aStream) ]
				ifFalse: [ aStream next ] ] ].
	parts size = 3 ifFalse: [ ^ self error: 'this is not a date' ].
	name := parts detect: [ :p | p isString and: [ p first isLetter ] ] ifNone: [ nil ].
	numbers := parts reject: [ :p | p == name ].
	name ifNotNil: [ ^ self year: numbers second asInteger month: name day: numbers first asInteger ].
	parts first size > 2 ifTrue: [ ^ self year: parts first asInteger month: parts second asInteger day: parts third asInteger ].
	^ self year: parts third asInteger month: parts first asInteger day: parts second asInteger
]
Date class >> digitsFrom: aStream [ ^ String streamContents: [ :s | [ aStream atEnd not and: [ aStream peek isDigit ] ] whileTrue: [ s nextPut: aStream next ] ] ]
Date class >> lettersFrom: aStream [ ^ String streamContents: [ :s | [ aStream atEnd not and: [ aStream peek isLetter ] ] whileTrue: [ s nextPut: aStream next ] ] ]
Date >> setDay: n [ day := n ]
Date >> daysSinceEpoch [ ^ day ]
Date >> julianDayNumber [ ^ day + 2440588 ]
"Year, month and day of the month."
Date >> parts [ | z era doe yoe doy mp d m |
	z := day + 719468.
	era := z // 146097.
	doe := z \\ 146097.
	yoe := (doe - (doe // 1460) + (doe // 36524) - (doe // 146096)) // 365.
	doy := doe - (365 * yoe + (yoe // 4) - (yoe // 100)).
	mp := (5 * doy + 2) // 153.
	d := doy - ((153 * mp + 2) // 5) + 1.
	m := mp < 10 ifTrue: [ mp + 3 ] ifFalse: [ mp - 9 ].
	^ { era * 400 + yoe + (m <= 2 ifTrue: [ 1 ] ifFalse: [ 0 ]). m. d }
]
Date >> year [ ^ self parts first ]
Date >> monthIndex [ ^ self parts second ]
Date >> month [ ^ self monthIndex ]
Date >> dayOfMonth [ ^ self parts third ]
Date >> monthName [ ^ Date nameOfMonth: self monthIndex ]
Date >> dayOfWeek [ ^ (day + 4) \\ 7 + 1 ]
Date >> dayOfWeekName [ ^ Date nameOfDay: self dayOfWeek ]
Date >> dayOfYear [ ^ day - (Date year: self year month: 1 day: 1) daysSinceEpoch + 1 ]
Date >> daysInMonth [ | p | p := self parts. ^ Date daysInMonth: p second forYear: p first ]
Date >> isLeapYear [ ^ Date isLeapYear: self year ]
Date >> addDays: n [ ^ self class daysSinceEpoch: day + n ]
Date >> subtractDays: n [ ^ self addDays: n negated ]
Date >> addMonths: n [ | p months y m |
	p := self parts. months := p first * 12 + p second - 1 + n. y := months // 12. m := months \\ 12 + 1.
	^ self class year: y month: m day: (p third min: (Date daysInMonth: m forYear: y))
]
Date >> subtractDate: aDate [ ^ day - aDate asDate daysSinceEpoch ]
Date >> next [ ^ self addDays: 1 ]
Date >> previous [ ^ self addDays: -1 ]
Date >> + aDuration [ ^ (self asDateAndTime + aDuration) asDate ]
Date >> - other [ ^ other isDate ifTrue: [ Duration days: day - other daysSinceEpoch ] ifFalse: [ (self asDateAndTime - other) asDate ] ]
Date >> isDate [ ^ true ]
Date >> asDate [ ^ self ]
Date >> asDateAndTime [ ^ DateAndTime date: self seconds: 0 offset: Duration zero ]
Date >> start [ ^ self asDateAndTime ]
Date >> = other [ ^ self class == other class and: [ day = other daysSinceEpoch ] ]
Date >> hash [ ^ day hash ]
Date >> < other [ ^ day < other asDate daysSinceEpoch ]
Date >> yyyymmdd [ ^ String streamContents: [ :s | self printOn: s format: #(3 2 1 $- 1 1 2) ] ]
Date >> yyyymmddOn: aStream [ aStream nextPutAll: self yyyymmdd ]
Date >> mmddyyyy [ ^ String streamContents: [ :s | self printOn: s format: #(2 1 3 $/ 1 1) ] ]
Date >> ddmmyyyy [ ^ String streamContents: [ :s | self printOn: s format: #(1 2 3 $/ 1 1) ] ]
Date >> printString: anArray [ ^ String streamContents: [ :s | self printOn: s format: anArray ] ]
"Order of day (1), month (2) and year (3), separator, how to print the month and the year, padding"
Date >> printFormat: anArray [ ^ self printString: anArray ]
Date >> printOn: aStream format: f [ | p width |
	p := self parts.
	width := f size > 6 ifTrue: [ f at: 7 ] ifFalse: [ 1 ].
	1 to: 3 do: [ :i | | which |
		which := f at: i.
		which = 1 ifTrue: [ aStream nextPutAll: (p third printPaddedWith: $0 to: width) ].
		which = 2 ifTrue: [
			(f at: 5) = 1 ifTrue: [ aStream nextPutAll: (p second printPaddedWith: $0 to: width) ].
			(f at: 5) = 2 ifTrue: [ aStream nextPutAll: ((Date nameOfMonth: p second) copyFrom: 1 to: 3) ].
			(f at: 5) = 3 ifTrue: [ aStream nextPutAll: (Date nameOfMonth: p second) ] ].
		which = 3 ifTrue: [ aStream nextPutAll: ((f at: 6) = 1 ifTrue: [ p first printPaddedWith: $0 to: 4 ] ifFalse: [ p first \\ 100 printPaddedWith: $0 to: 2 ]) ].
		i < 3 ifTrue: [ aStream nextPut: (f at: 4) asCharacter ] ]
]
Date >> printOn: aStream [ aStream nextPutAll: (self printString: #(1 2 3 $  3 1)) ]
Date >> printOn: aStream isoOnly: x [ aStream nextPutAll: self yyyymmdd ]

"A time of day is the number of seconds since midnight."
Class { #name : 'Time', #superclass : 'Magnitude', #instVars : [ 'seconds' ], #category : 'Kernel-Chronology' }
Time class >> seconds: n [ ^ self basicNew setSeconds: n \\ 86400 ]
Time class >> fromSeconds: n [ ^ self seconds: n ]
Time class >> hour: h minute: m second: s [ ^ self seconds: (h * 60 + m) * 60 + s ]
Time class >> hour: h minute: m [ ^ self hour: h minute: m second: 0 ]
Time class >> midnight [ ^ self seconds: 0 ]
Time class >> noon [ ^ self seconds: 43200 ]
Time class >> now [ ^ DateAndTime now asTime ]
Time class >> millisecondClockValue [ ^ DateAndTime blockTime ]
Time class >> primMillisecondClock [ ^ DateAndTime blockTime ]
Time class >> primUTCMicrosecondsClock [ ^ DateAndTime blockTime * 1000 ]
Time class >> millisecondsToRun: aBlock [ | start | start := self millisecondClockValue. aBlock value. ^ self millisecondClockValue - start ]
Time class >> millisecondsSince: n [ ^ DateAndTime blockTime - n ]
Time class >> fromString: aString [ ^ self readFrom: aString readStream ]
Time class >> readFrom: aStream [ | h m s |
	aStream skipSeparators.
	h := (Date digitsFrom: aStream) asInteger. m := 0. s := 0.
	aStream peek = $: ifTrue: [ aStream next. m := (Date digitsFrom: aStream) asInteger ].
	aStream peek = $: ifTrue: [ aStream next. s := (Date digitsFrom: aStream) asInteger ].
	aStream peek = $. ifTrue: [ | f | aStream next. f := Date digitsFrom: aStream. s := s + (f asInteger / (10 raisedTo: f size)) ].
	(aStream peek = $  or: [ aStream peek notNil and: [ aStream peek isLetter ] ]) ifTrue: [ | pm |
		[ aStream peek = $  ] whileTrue: [ aStream next ].
		(aStream peek notNil and: [ 'aApP' includes: aStream peek ]) ifTrue: [
			pm := 'pP' includes: aStream next. aStream next.
			h := h \\ 12 + (pm ifTrue: [ 12 ] ifFalse: [ 0 ]) ] ].
	^ self hour: h minute: m second: s
]
Time >> setSeconds: n [ seconds := n ]
Time >> asTime [ ^ self ]
Time >> asSeconds [ ^ seconds truncated ]
Time >> totalSeconds [ ^ seconds ]
Time >> asDuration [ ^ Duration seconds: seconds ]
Time >> hour [ ^ seconds // 3600 ]
Time >> hours [ ^ self hour ]
Time >> hour24 [ ^ self hour ]
Time >> hour12 [ ^ (self hour - 1) \\ 12 + 1 ]
Time >> minute [ ^ seconds \\ 3600 // 60 ]
Time >> minutes [ ^ self minute ]
Time >> second [ ^ seconds \\ 60 // 1 ]
Time >> seconds [ ^ self second ]
Time >> nanoSecond [ ^ (seconds \\ 1 * 1000000000) truncated ]
Time >> addSeconds: n [ ^ self class seconds: seconds + n ]
Time >> addTime: t [ ^ self class seconds: seconds + t asDuration totalSeconds ]
Time >> subtractTime: t [ ^ self class seconds: seconds - t asDuration totalSeconds ]
Time >> = other [ ^ self class == other class and: [ seconds = other totalSeconds ] ]
Time >> hash [ ^ seconds hash ]
Time >> < other [ ^ seconds < other asTime totalSeconds ]
Time >> print24 [ ^ String streamContents: [ :s | self print24: true on: s ] ]
Time >> print24: is24 on: aStream [ self print24: is24 showSeconds: true on: aStream ]
Time >> print24: is24 showSeconds: show on: aStream [
	is24
		ifTrue: [ aStream nextPutAll: (self hour printPaddedWith: $0 to: 2) ]
		ifFalse: [ aStream print: self hour12 ].
	aStream nextPut: $:; nextPutAll: (self minute printPaddedWith: $0 to: 2).
	show ifTrue: [
		aStream nextPut: $:; nextPutAll: (self second printPaddedWith: $0 to: 2).
		self nanoSecond = 0 ifFalse: [ aStream nextPut: $.; nextPutAll: (self nanoSecond printPaddedWith: $0 to: 9) ] ].
	is24 ifFalse: [ aStream nextPutAll: (self hour < 12 ifTrue: [ ' am' ] ifFalse: [ ' pm' ]) ]
]
Time >> printOn: aStream [ self print24: false on: aStream ]

"A moment: UTC seconds since 1970, and the offset it is shown with. Local time is UTC."
Class { #name : 'DateAndTime', #superclass : 'Magnitude', #instVars : [ 'utc', 'offset' ], #category : 'Kernel-Chronology' }
DateAndTime class >> utc: n offset: aDuration [ ^ self basicNew setUtc: n offset: aDuration ]
DateAndTime class >> date: aDate seconds: s offset: aDuration [ ^ self utc: aDate daysSinceEpoch * 86400 + s - aDuration totalSeconds offset: aDuration ]
DateAndTime class >> date: aDate time: aTime [ ^ self date: aDate seconds: aTime totalSeconds offset: Duration zero ]
DateAndTime class >> year: y month: mo day: d [ ^ self year: y month: mo day: d hour: 0 minute: 0 second: 0 offset: Duration zero ]
DateAndTime class >> year: y day: n [ ^ self date: (Date year: y day: n) seconds: 0 offset: Duration zero ]
DateAndTime class >> year: y month: mo day: d hour: h minute: m [ ^ self year: y month: mo day: d hour: h minute: m second: 0 offset: Duration zero ]
DateAndTime class >> year: y month: mo day: d hour: h minute: m second: s [ ^ self year: y month: mo day: d hour: h minute: m second: s offset: Duration zero ]
DateAndTime class >> year: y month: mo day: d hour: h minute: m second: s offset: o [
	^ self date: (Date year: y month: mo day: d) seconds: (h * 60 + m) * 60 + s offset: o asDuration
]
DateAndTime class >> year: y month: mo day: d hour: h minute: m second: s nanoSecond: n offset: o [
	^ self year: y month: mo day: d hour: h minute: m second: s + (n / 1000000000) offset: o
]
DateAndTime class >> epoch [ ^ self utc: 0 offset: Duration zero ]
DateAndTime class >> unixEpoch [ ^ self epoch ]
DateAndTime class >> fromUnixTime: n [ ^ self utc: n offset: Duration zero ]
DateAndTime class >> fromSeconds: n [ ^ self utc: n offset: Duration zero ]
"Milliseconds since 1970, from the block this runs in."
DateAndTime class >> blockTime [
	<rholang: 'new r, b in { $rt("uri")!("rho:block:data", ctx, *r) | for (@u <- r) { @u!(*b) | for (_, _, @t <- b) { match t { Int => { new e in { $rt("elapsed")!(*e) | for (@ms <- e) { ret!(t + ms) } } } } } } }'>
	^ 'rho:block:data'
]
DateAndTime class >> now [ ^ self utc: self blockTime / 1000 offset: Duration zero ]
DateAndTime class >> today [ ^ Date today asDateAndTime ]
DateAndTime class >> fromString: aString [ ^ self readFrom: aString readStream ]
DateAndTime class >> readFrom: aStream [ | date time offset |
	date := Date readFrom: aStream.
	time := Time midnight. offset := Duration zero.
	aStream atEnd ifFalse: [ aStream next. time := Time readFrom: aStream ].
	aStream atEnd ifFalse: [ | c sign h m |
		c := aStream next.
		(c = $+ or: [ c = $- ]) ifTrue: [
			sign := c = $- ifTrue: [ -1 ] ifFalse: [ 1 ].
			h := (aStream next: 2) asInteger. m := 0.
			aStream peek = $: ifTrue: [ aStream next ].
			aStream atEnd ifFalse: [ m := (aStream next: 2) asInteger ].
			offset := Duration seconds: (h * 60 + m) * 60 * sign ] ].
	^ self date: date seconds: time totalSeconds offset: offset
]
DateAndTime >> setUtc: n offset: aDuration [ utc := n. offset := aDuration ]
DateAndTime >> asDateAndTime [ ^ self ]
DateAndTime >> asTimeStamp [ ^ self ]
DateAndTime >> utcSeconds [ ^ utc ]
DateAndTime >> asUnixTime [ ^ utc floor ]
DateAndTime >> asSeconds [ ^ utc floor + 2177452800 ]
DateAndTime >> offset [ ^ offset ]
DateAndTime >> offset: aDuration [ ^ self class utc: utc offset: aDuration asDuration ]
DateAndTime >> translateToUTC [ ^ self offset: Duration zero ]
DateAndTime >> asUTC [ ^ self offset: Duration zero ]
DateAndTime >> asLocal [ ^ self offset: Duration zero ]
DateAndTime >> localSeconds [ ^ utc + offset totalSeconds ]
DateAndTime >> asDate [ ^ Date daysSinceEpoch: self localSeconds // 86400 ]
DateAndTime >> asTime [ ^ Time seconds: self localSeconds \\ 86400 ]
DateAndTime >> year [ ^ self asDate year ]
DateAndTime >> month [ ^ self asDate monthIndex ]
DateAndTime >> monthIndex [ ^ self asDate monthIndex ]
DateAndTime >> monthName [ ^ self asDate monthName ]
DateAndTime >> dayOfMonth [ ^ self asDate dayOfMonth ]
DateAndTime >> dayOfWeek [ ^ self asDate dayOfWeek ]
DateAndTime >> dayOfWeekName [ ^ self asDate dayOfWeekName ]
DateAndTime >> dayOfYear [ ^ self asDate dayOfYear ]
DateAndTime >> hour [ ^ self asTime hour ]
DateAndTime >> hours [ ^ self asTime hour ]
DateAndTime >> hour24 [ ^ self asTime hour ]
DateAndTime >> hour12 [ ^ self asTime hour12 ]
DateAndTime >> minute [ ^ self asTime minute ]
DateAndTime >> minutes [ ^ self asTime minute ]
DateAndTime >> second [ ^ self asTime second ]
DateAndTime >> seconds [ ^ self asTime second ]
DateAndTime >> nanoSecond [ ^ self asTime nanoSecond ]
DateAndTime >> midnight [ ^ self class date: self asDate seconds: 0 offset: offset ]
DateAndTime >> + aDuration [ ^ self class utc: utc + aDuration asDuration totalSeconds offset: offset ]
DateAndTime >> - other [
	^ (other isKindOf: Duration)
		ifTrue: [ self class utc: utc - other totalSeconds offset: offset ]
		ifFalse: [ Duration seconds: utc - other asDateAndTime utcSeconds ]
]
DateAndTime >> = other [ ^ self class == other class and: [ utc = other utcSeconds ] ]
DateAndTime >> hash [ ^ utc hash ]
DateAndTime >> < other [ ^ utc < other asDateAndTime utcSeconds ]
DateAndTime >> printOn: aStream [ | total |
	aStream nextPutAll: self asDate yyyymmdd; nextPut: $T.
	self asTime print24: true on: aStream.
	aStream nextPut: (offset negative ifTrue: [ $- ] ifFalse: [ $+ ]).
	total := offset totalSeconds abs.
	aStream nextPutAll: (total // 3600 printPaddedWith: $0 to: 2); nextPut: $:; nextPutAll: (total \\ 3600 // 60 printPaddedWith: $0 to: 2)
]
Class { #name : 'TimeStamp', #superclass : 'DateAndTime', #category : 'Kernel-Chronology' }
Object >> isDate [ ^ false ]

Class { #name : 'Timespan', #superclass : 'Magnitude', #instVars : [ 'start', 'duration' ], #category : 'Kernel-Chronology' }
Timespan class >> starting: a duration: d [ ^ self basicNew setStart: a asDateAndTime duration: d asDuration ]
Timespan class >> starting: a ending: b [ ^ self starting: a duration: b asDateAndTime - a asDateAndTime ]
Timespan >> setStart: a duration: d [ start := a. duration := d ]
Timespan >> start [ ^ start ]
Timespan >> duration [ ^ duration ]
"The last nanosecond that belongs to it."
Timespan >> end [ ^ duration totalSeconds = 0 ifTrue: [ start ] ifFalse: [ start + (Duration seconds: duration totalSeconds - (1 / 1000000000)) ] ]
Timespan >> next [ ^ self class starting: start + duration duration: duration ]
Timespan >> previous [ ^ self class starting: start - duration duration: duration ]
Timespan >> asDateAndTime [ ^ start ]
Timespan >> asDuration [ ^ duration ]
Timespan >> asDate [ ^ start asDate ]
Timespan >> includes: x [ ^ (x isKindOf: Timespan) ifTrue: [ (self includes: x start) and: [ self includes: x end ] ] ifFalse: [ x asDateAndTime between: start and: self end ] ]
Timespan >> intersection: t [ | a b | a := start max: t start. b := self end min: t end. ^ a > b ifTrue: [ nil ] ifFalse: [ self class starting: a ending: b + (Duration seconds: 1 / 1000000000) ] ]
Timespan >> + aDuration [ ^ self class starting: start + aDuration duration: duration ]
Timespan >> - other [ ^ (other isKindOf: Duration) ifTrue: [ self + other negated ] ifFalse: [ start - other asDateAndTime ] ]
Timespan >> < other [ ^ start < other asDateAndTime ]
Timespan >> = other [ ^ self species = other species and: [ start = other start and: [ duration = other duration ] ] ]
Timespan >> hash [ ^ start hash + duration hash ]
Timespan >> printOn: aStream [ aStream nextPutAll: 'a '; nextPutAll: self class name; nextPut: $(; print: start; nextPut: $D; print: duration; nextPut: $) ]
