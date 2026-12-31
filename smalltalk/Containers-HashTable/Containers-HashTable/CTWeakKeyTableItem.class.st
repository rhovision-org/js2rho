Class {
	#name : 'CTWeakKeyTableItem',
	#superclass : 'CTTableItem',
	#category : 'Containers-HashTable-Hash',
	#package : 'Containers-HashTable',
	#tag : 'Hash'
}

{ #category : 'accessing' }
CTWeakKeyTableItem >> key [
	^key first
]

{ #category : 'accessing' }
CTWeakKeyTableItem >> key: anObject [
	key := WeakArray with: anObject.
	keyHash := anObject hash.
]
