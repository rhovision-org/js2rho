"Classes, inheritance, class-side state and non-local return, in Tonel syntax"
Class {
	#name : 'Account',
	#superclass : 'Object',
	#instVars : [ 'balance' ],
	#classInstVars : [ 'count' ],
	#category : 'Example'
}

{ #category : 'instance creation' }
Account class >> new [
	count := (count ifNil: [ 0 ]) + 1.
	^ super new
]

{ #category : 'accessing' }
Account class >> count [
	^ count
]

{ #category : 'initialization' }
Account >> initialize [
	super initialize.
	balance := 0
]

{ #category : 'accessing' }
Account >> balance [
	^ balance
]

{ #category : 'operations' }
Account >> deposit: amount [
	amount <= 0 ifTrue: [ ^ self error: 'bad amount' ].
	balance := balance + amount
]

{ #category : 'operations' }
Account >> firstOver: limit in: aCollection [
	aCollection do: [ :each | each > limit ifTrue: [ ^ each ] ].
	^ nil
]

{ #category : 'printing' }
Account >> printOn: aStream [
	super printOn: aStream.
	aStream nextPut: $(; print: balance; nextPut: $)
]

Class {
	#name : 'Savings',
	#superclass : 'Account',
	#category : 'Example'
}

{ #category : 'operations' }
Savings >> deposit: amount [
	super deposit: amount.
	balance := balance + 1
]
