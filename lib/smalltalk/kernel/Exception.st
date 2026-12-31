Class {
	#name : 'Exception',
	#superclass : 'Object',
	#instVars : [ 'signalReturn', 'signalContext', 'handler', 'messageText', 'signaler', 'tag' ],
	#category : 'Kernel-Exceptions'
}
Exception class >> signal [ ^ self new signal ]
Exception class >> signal: aString [ ^ self new signal: aString ]
Exception class >> signal: aString with: aTag [ ^ self new tag: aTag; signal: aString ]
Exception class >> new: aString [ ^ self new messageText: aString ]
Exception class >> handles: anException [ ^ anException isKindOfClass: self ]
Exception class >> , anExceptionSelector [ ^ ExceptionSet new add: self; add: anExceptionSelector; yourself ]
Exception >> isKindOfClass: aClass [
	<rholang: 'match (self, aClass) { ((c, _), (_, d)) => { $rt("isA")!(c, d, *ret) } }'>
]
Exception >> isException [ ^ true ]
Exception >> signal [
	<rholang: 'match self { (_, o) => { for (@[_, _, _ ...rest], @el <- $state(o)) {
		$state(o)!([*ret, ctx, Nil] ++ rest, el) | $rt("raise")!(self, ctx, ctx)
	} } }'>
]
Exception >> signal: aString [ messageText := aString. ^ self signal ]
Exception >> signalIn: aContext [ ^ self signal ]
Exception >> raise [ ^ self signal ]
Exception >> messageText [ ^ messageText ifNil: [ self description ] ]
Exception >> messageText: aString [ messageText := aString ]
Exception >> description [ ^ messageText isNil ifTrue: [ self class name ] ifFalse: [ self class name , ': ' , messageText asString ] ]
Exception >> signaler [ ^ signaler ]
Exception >> signaler: anObject [ signaler := anObject ]
Exception >> receiver [ ^ signaler ]
Exception >> signalerContext [ ^ nil ]
Exception >> signalContext [ ^ nil ]
Exception >> tag [ ^ tag ifNil: [ self messageText ] ]
Exception >> tag: anObject [ tag := anObject ]
Exception >> isResumable [ ^ true ]
Exception >> defaultAction [ ^ UnhandledError signalForException: self ]
Exception >> debug [ ^ self unhandledErrorAction ]
Exception >> noHandler [ ^ self unhandledErrorAction ]
Exception >> unhandledErrorAction [ <rholang: '$rt("uncaught")!(self, ctx)'> ]
Exception >> isNested [ <rholang: 'match self { (_, o) => { for (@[_, sctx, h ..._], _ <<- $state(o)) { new r in {
	match h { (_, outer) => { $rt("findHandler")!(self, outer, *r) } _ => { $rt("findHandler")!(self, sctx, *r) } } |
	for (@f <- r) { ret!(f != Nil) } } } } }'> ]
Exception >> return [ ^ self return: nil ]
Exception >> return: aValue [ <rholang: '$rt("excReturn")!(self, aValue, ctx)'> ]
Exception >> resume [ ^ self resume: nil ]
Exception >> resume: aValue [
	self isResumable ifFalse: [ ^ IllegalResumeAttempt new signal: 'cannot resume from ' , self class name ].
	^ self resumeUnchecked: aValue
]
Exception >> resumeUnchecked: aValue [
	<rholang: 'match self { (_, o) => { for (@[sret, sctx ..._], _ <<- $state(o)) {
		new r in { $rt("unwind")!(ctx, sctx, *r) | for (_ <- r) { @sret!(aValue) } }
	} } }'>
]
Exception >> retry [
	<rholang: 'match self { (_, o) => { for (@[_, _, ((cls, h, blk, hret), outer) ..._], _ <<- $state(o)) {
		new r in { $rt("unwind")!(ctx, outer, *r) | for (_ <- r) { $rt("onDo")!(blk, cls, h, outer, hret) } }
	} } }'>
]
Exception >> retryUsing: aBlock [
	<rholang: 'match self { (_, o) => { for (@[_, _, ((_, _, _, hret), outer) ..._], _ <<- $state(o)) {
		new r in { $rt("unwind")!(ctx, outer, *r) | for (_ <- r) { $send("value")!(aBlock, outer, hret) } }
	} } }'>
]
Exception >> pass [
	<rholang: 'match self { (_, o) => { for (@[_, _, (_, outer) ..._], _ <<- $state(o)) { $rt("raise")!(self, outer, ctx) } } }'>
]
Exception >> outer [
	<rholang: 'match self { (_, o) => { for (@[_, _, (h, outer) ...rest], @el <- $state(o)) {
		$state(o)!([*ret, ctx, (h, outer)] ++ rest, el) | $rt("raise")!(self, outer, ctx) } } }'>
]
Exception >> signalerObject: x [ signaler := x ]
Exception >> printOn: aStream [ aStream nextPutAll: self description ]
Exception >> freeze [ ]

Class { #name : 'ExceptionSet', #superclass : 'Object', #instVars : [ 'exceptions' ], #category : 'Kernel-Exceptions' }
ExceptionSet >> initialize [ exceptions := OrderedCollection new ]
ExceptionSet >> add: e [ exceptions add: e ]
ExceptionSet >> , e [ self add: e ]
ExceptionSet >> handles: anException [ ^ exceptions anySatisfy: [ :e | e handles: anException ] ]

Class { #name : 'Error', #superclass : 'Exception', #category : 'Kernel-Exceptions' }
Error >> isResumable [ ^ false ]
Class { #name : 'UnhandledException', #superclass : 'Exception', #category : 'Kernel-Exceptions' }
"Signalled when nothing handles an exception, so that a handler for this class sees only those."
Class { #name : 'UnhandledError', #superclass : 'UnhandledException', #instVars : [ 'exception' ], #category : 'Kernel-Exceptions' }
UnhandledError class >> signalForException: e [ ^ self new exception: e; signal ]
UnhandledError >> exception [ ^ exception ]
UnhandledError >> exception: e [ exception := e ]
UnhandledError >> isResumable [ ^ exception isResumable ]
UnhandledError >> defaultAction [ ^ exception unhandledErrorAction ]
Class { #name : 'Notification', #superclass : 'Exception', #category : 'Kernel-Exceptions' }
Notification >> defaultAction [ ^ nil ]
Class { #name : 'Warning', #superclass : 'Notification', #category : 'Kernel-Exceptions' }
Class { #name : 'Deprecation', #superclass : 'Warning', #category : 'Kernel-Exceptions' }
Class { #name : 'Halt', #superclass : 'Exception', #category : 'Kernel-Exceptions' }
Halt class >> now [ ^ self signal ]
Class { #name : 'AssertionFailure', #superclass : 'Error', #category : 'Kernel-Exceptions' }
Class { #name : 'ArithmeticError', #superclass : 'Error', #category : 'Kernel-Exceptions' }
ArithmeticError >> isResumable [ ^ true ]
Class { #name : 'ZeroDivide', #superclass : 'ArithmeticError', #instVars : [ 'dividend' ], #category : 'Kernel-Exceptions' }
ZeroDivide >> dividend [ ^ dividend ]
ZeroDivide >> dividend: n [ dividend := n ]
Class { #name : 'FloatingPointException', #superclass : 'ArithmeticError', #category : 'Kernel-Exceptions' }
Class { #name : 'MessageNotUnderstood', #superclass : 'Error', #instVars : [ 'message', 'receiver' ], #category : 'Kernel-Exceptions' }
MessageNotUnderstood >> message [ ^ message ]
MessageNotUnderstood >> message: m [ message := m ]
MessageNotUnderstood >> receiver [ ^ receiver ]
MessageNotUnderstood >> receiver: r [ receiver := r ]
MessageNotUnderstood >> isResumable [ ^ true ]
MessageNotUnderstood >> messageText [ ^ messageText ifNil: [ self dnuText ] ]
MessageNotUnderstood >> description [ ^ 'MessageNotUnderstood: ' , self messageText ]
MessageNotUnderstood >> dnuText [ ^ (receiver isBehavior ifTrue: [ receiver name , ' class' ] ifFalse: [ receiver class name ]) , '>>' , message selector asString ]
Class { #name : 'NotFound', #superclass : 'Error', #instVars : [ 'object', 'collection' ], #category : 'Kernel-Exceptions' }
NotFound class >> signalFor: anObject [ ^ self new object: anObject; signal: anObject printString , ' not found' ]
NotFound class >> signalFor: anObject in: aCollection [ ^ self new object: anObject; signal: anObject printString , ' not found in ' , aCollection class name ]
NotFound >> object [ ^ object ]
NotFound >> object: x [ object := x ]
NotFound >> collection: x [ collection := x ]
Class { #name : 'KeyNotFound', #superclass : 'NotFound', #category : 'Kernel-Exceptions' }
KeyNotFound >> key [ ^ object ]
KeyNotFound >> key: k [ object := k ]
KeyNotFound >> messageText [ ^ messageText ifNil: [ 'key ' , object printString , ' not found' ] ]
KeyNotFound >> description [ ^ 'KeyNotFound: ' , self messageText ]
Class { #name : 'ValueNotFound', #superclass : 'NotFound', #category : 'Kernel-Exceptions' }
Class { #name : 'SubscriptOutOfBounds', #superclass : 'Error', #instVars : [ 'subscript' ], #category : 'Kernel-Exceptions' }
SubscriptOutOfBounds class >> signalFor: i [ ^ self new subscript: i; signal ]
SubscriptOutOfBounds >> subscript [ ^ subscript ]
SubscriptOutOfBounds >> subscript: i [ subscript := i ]
SubscriptOutOfBounds >> messageText [ ^ messageText ifNil: [ 'Index ' , subscript printString , ' out of bounds' ] ]
SubscriptOutOfBounds >> description [ ^ 'SubscriptOutOfBounds: ' , self messageText ]
Class { #name : 'CollectionIsEmpty', #superclass : 'Error', #instVars : [ 'collection' ], #category : 'Kernel-Exceptions' }
CollectionIsEmpty class >> signalWith: aCollection [ ^ self new signal: 'Access beyond end of object' ]
Class { #name : 'SizeMismatch', #superclass : 'Error', #category : 'Kernel-Exceptions' }
Class { #name : 'DomainError', #superclass : 'ArithmeticError', #category : 'Kernel-Exceptions' }
Class { #name : 'InvalidArgumentError', #superclass : 'Error', #category : 'Kernel-Exceptions' }
Class { #name : 'IllegalResumeAttempt', #superclass : 'Error', #category : 'Kernel-Exceptions' }
Class { #name : 'NonBooleanReceiver', #superclass : 'Error', #instVars : [ 'object' ], #category : 'Kernel-Exceptions' }
NonBooleanReceiver >> object: x [ object := x ]
Class { #name : 'BlockCannotReturn', #superclass : 'Error', #instVars : [ 'result' ], #category : 'Kernel-Exceptions' }
BlockCannotReturn >> result: x [ result := x ]
BlockCannotReturn >> result [ ^ result ]
Class { #name : 'ArgumentsCountMismatch', #superclass : 'Error', #category : 'Kernel-Exceptions' }
Class { #name : 'SubclassResponsibility', #superclass : 'Error', #category : 'Kernel-Exceptions' }
Class { #name : 'ShouldNotImplement', #superclass : 'Error', #category : 'Kernel-Exceptions' }
Class { #name : 'ShouldBeImplemented', #superclass : 'Error', #category : 'Kernel-Exceptions' }
