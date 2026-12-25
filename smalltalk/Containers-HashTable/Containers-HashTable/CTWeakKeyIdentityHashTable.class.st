Class {
	#name : 'CTWeakKeyIdentityHashTable',
	#superclass : 'CTWeakKeyHashTable',
	#category : 'Containers-HashTable-Hash',
	#package : 'Containers-HashTable',
	#tag : 'Hash'
}

{ #category : 'private' }
CTWeakKeyIdentityHashTable >> hashFor: anObject [
	^ anObject identityHash
]

{ #category : 'private' }
CTWeakKeyIdentityHashTable >> is: anObject sameAs: anotherObject [
	^ anObject == anotherObject
]
