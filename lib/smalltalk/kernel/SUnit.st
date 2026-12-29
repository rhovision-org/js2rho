Class { #name : 'TestFailure', #superclass : 'AssertionFailure', #category : 'SUnit' }
Class { #name : 'TestSkipped', #superclass : 'Exception', #category : 'SUnit' }
Class { #name : 'TestAsserter', #superclass : 'Object', #category : 'SUnit' }
TestAsserter >> assert: aBoolean [
	(aBoolean == true or: [ aBoolean value == true ]) ifFalse: [ self failWith: 'Assertion failed' ]
]
TestAsserter >> failWith: aString [ TestFailure new signal: aString asString ]
TestAsserter >> assert: aBoolean description: aString [ aBoolean value == true ifFalse: [ self failWith: aString value ] ]
TestAsserter >> assert: aBoolean description: aString resumable: r [ self assert: aBoolean description: aString ]
TestAsserter >> assert: actual equals: expected [
	actual = expected ifFalse: [ self failWith: 'Got ' , actual printString , ' instead of ' , expected printString , '.' ]
]
TestAsserter >> assert: actual identicalTo: expected [
	actual == expected ifFalse: [ self failWith: 'Got ' , actual printString , ' which is not identical to ' , expected printString , '.' ]
]
TestAsserter >> assert: a closeTo: b [ self assert: (a - b) abs < (1 / 10000) ]
TestAsserter >> assert: a closeTo: b precision: p [ self assert: (a - b) abs <= p ]
TestAsserter >> assert: a hasEqualElements: b [ self assert: (a includesAll: b). self assert: (b includesAll: a) ]
TestAsserter >> assertCollection: a equals: b [ self assert: a equals: b ]
TestAsserter >> assertCollection: a hasSameElements: b [ self assert: (a includesAll: b). self assert: (b includesAll: a) ]
TestAsserter >> assertCollection: a includesAll: b [ self assert: (a includesAll: b) ]
TestAsserter >> assertEmpty: c [ self assert: c isEmpty description: c printString , ' should have been empty' ]
TestAsserter >> denyEmpty: c [ self assert: c isEmpty not description: c printString , ' should not have been empty' ]
TestAsserter >> deny: aBoolean [ self assert: aBoolean value == false ]
TestAsserter >> deny: aBoolean description: aString [ self assert: aBoolean value == false description: aString ]
TestAsserter >> deny: a equals: b [ self assert: (a = b) not description: 'Unexpected equality of ' , a printString ]
TestAsserter >> deny: a identicalTo: b [ self assert: a ~~ b description: 'Unexpected identity of ' , a printString ]
TestAsserter >> signalFailure: aString [ self failWith: aString ]
TestAsserter >> fail [ self failWith: 'Failure' ]
TestAsserter >> fail: aString [ self failWith: aString ]
TestAsserter >> skip [ TestSkipped new signal: 'Test skipped' ]
TestAsserter >> skip: aString [ TestSkipped new signal: aString ]
TestAsserter >> should: aBlock [ self assert: aBlock value ]
TestAsserter >> should: aBlock description: aString [ self assert: aBlock value description: aString ]
TestAsserter >> shouldnt: aBlock [ self deny: aBlock value ]
TestAsserter >> does: aBlock raise: anException [ [ aBlock value ] on: anException do: [ :e | ^ true ]. ^ false ]
TestAsserter >> should: aBlock raise: anException [
	(self does: aBlock raise: anException) ifFalse: [ self failWith: 'Block should have raised ' , anException printString ]
]
TestAsserter >> should: aBlock raise: anException description: aString [ (self does: aBlock raise: anException) ifFalse: [ self failWith: aString ] ]
TestAsserter >> should: aBlock raise: anException withExceptionDo: aHandler [
	[ aBlock value ] on: anException do: [ :e | aHandler value: e. ^ self ].
	self failWith: 'Block should have raised ' , anException printString
]
TestAsserter >> should: aBlock raise: anException whoseDescriptionIncludes: part description: aString [
	self should: aBlock raise: anException withExceptionDo: [ :e | self assert: (e description includesSubstring: part) description: aString ]
]
TestAsserter >> shouldnt: aBlock raise: anException [ (self does: aBlock raise: anException) ifTrue: [ self failWith: 'Block should not have raised ' , anException printString ] ]
TestAsserter >> shouldnt: aBlock raise: anException description: aString [ (self does: aBlock raise: anException) ifTrue: [ self failWith: aString ] ]
TestAsserter >> shouldRaiseError: aBlock [ ^ self should: aBlock raise: Error ]
TestAsserter >> should: aBlock notTakeMoreThan: d [ aBlock value ]
TestAsserter >> executeShould: aBlock inScopeOf: e [ ^ self does: aBlock raise: e ]

Class { #name : 'TestCase', #superclass : 'TestAsserter', #instVars : [ 'testSelector' ], #category : 'SUnit' }
TestCase class >> selector: aSymbol [ ^ self new setTestSelector: aSymbol ]
TestCase class >> isAbstract [ ^ self name = 'TestCase' ]
TestCase class >> resources [ ^ #() ]
TestCase class >> defaultTimeLimit [ ^ Duration seconds: 10 ]
TestCase >> setTestSelector: aSymbol [ testSelector := aSymbol ]
TestCase >> selector [ ^ testSelector ]
TestCase >> setUp [ ]
TestCase >> tearDown [ ]
TestCase >> timeLimit: d [ ]
TestCase >> defaultTimeout [ ^ Duration seconds: 10 ]
TestCase >> defaultTimeLimit [ ^ Duration seconds: 10 ]
TestCase >> logFailure: x [ ]
TestCase >> printOn: aStream [ aStream nextPutAll: self class name; nextPutAll: '>>#'; nextPutAll: testSelector asString ]
"Run one test, given as a block, between setUp and tearDown. Answers 'pass' or what went wrong."
TestCase >> outcomeOf: aBlock [
	^ [ [ self setUp. aBlock value ] ensure: [ self tearDown ]. 'pass' ]
		on: Exception
		do: [ :e | (e isKindOfClass: TestSkipped)
			ifTrue: [ 'skip: ' , e messageText asString ]
			ifFalse: [ (e isKindOfClass: Notification)
				ifTrue: [ e resume ]
				ifFalse: [ ((e isKindOfClass: TestFailure) ifTrue: [ 'fail: ' ] ifFalse: [ 'error: ' ]) , e description ] ] ]
]
TestCase >> run [ ^ self outcomeOf: [ self perform: testSelector ] ]
TestCase >> debug [ self setUp. [ self perform: testSelector ] ensure: [ self tearDown ] ]
TestCase >> executionProcessMonitor [ ^ ProcessMonitorTestService new ]
Class { #name : 'ProcessMonitorTestService', #superclass : 'Object', #category : 'SUnit' }
ProcessMonitorTestService >> enable [ ]
ProcessMonitorTestService >> disable [ ]
Class { #name : 'DefaultExecutionEnvironment', #superclass : 'Object', #category : 'SUnit' }
DefaultExecutionEnvironment class >> beActive [ ]
Class { #name : 'ParametrizedTestCase', #superclass : 'TestCase', #category : 'SUnit' }
ParametrizedTestCase class >> isAbstract [ ^ self name = 'ParametrizedTestCase' ]
Class { #name : 'ClassTestCase', #superclass : 'TestCase', #category : 'SUnit' }
Class { #name : 'TestResource', #superclass : 'TestAsserter', #category : 'SUnit' }
TestResource class >> current [ ^ self new setUp; yourself ]
TestResource >> setUp [ ]
Class { #name : 'TestResult', #superclass : 'Object', #category : 'SUnit' }
TestResult class >> failure [ ^ TestFailure ]
TestResult class >> error [ ^ Error ]
TestResult class >> exError [ ^ Error ]
TestResult class >> resumableFailure [ ^ TestFailure ]
