Class {
	#name : 'CTIdentityHashTable',
	#superclass : 'CTHashTable',
	#category : 'Containers-HashTable-Hash',
	#package : 'Containers-HashTable',
	#tag : 'Hash'
}

{ #category : 'private' }
CTIdentityHashTable >> hashFor: anObject [
	^ anObject identityHash
]

{ #category : 'private' }
CTIdentityHashTable >> is: anObject sameAs: anotherObject [
	^ anObject == anotherObject
]
