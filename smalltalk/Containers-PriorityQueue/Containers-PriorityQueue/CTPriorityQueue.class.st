Class {
	#name : 'CTPriorityQueue',
	#superclass : 'Object',
	#instVars : [
		'elements',
		'sortBlock'
	],
	#category : 'Containers-PriorityQueue',
	#package : 'Containers-PriorityQueue'
}

{ #category : 'instance creation' }
CTPriorityQueue class >> new: anInteger [
    ^ self basicNew initialize: anInteger
]

{ #category : 'comparing' }
CTPriorityQueue >> = anObject [
    "Two priority queues are equal if they contain the exact same elements, regardless of internal heap layout"
    
    self class = anObject class ifFalse: [ ^ false ].
    self size = anObject size ifFalse: [ ^ false ].
    
    ^ self elements asArray sorted = anObject elements asArray sorted

]

{ #category : 'add/remove' }
CTPriorityQueue >> add: anElement [
    elements addLast: anElement.
    self bubbleUp: elements size.
    ^ anElement
]

{ #category : 'add/remove' }
CTPriorityQueue >> addAll: aCollection [
    "Add all elements of the given collection to the priority queue."
    aCollection do: [ :each | self add: each ].
    ^ self
]

{ #category : 'private' }
CTPriorityQueue >> bubbleUp: initialIndex [
    | currentIndex parentIndex |
    currentIndex := initialIndex.
    
    [ currentIndex > 1 ] whileTrue: [
        parentIndex := currentIndex // 2.
        (sortBlock value: (elements at: currentIndex) value: (elements at: parentIndex))
            ifTrue: [
                elements swap: currentIndex with: parentIndex.
                currentIndex := parentIndex
            ]
            ifFalse: [ ^ self ]
    ]
]

{ #category : 'accessing' }
CTPriorityQueue >> elements [
    ^ elements
]

{ #category : 'accessing' }
CTPriorityQueue >> first [
    self isEmpty ifTrue: [ self error: 'Priority queue is empty' ].
    ^ elements first
]

{ #category : 'comparing' }
CTPriorityQueue >> hash [
    "The hash must be consistent with the equality check. If two objects are equal, their hashes must be identical."
    
    | hashValue |
    hashValue := self class hash.
    self elements asArray sorted do: [ :each | 
        hashValue := hashValue bitXor: each hash ].
    ^ hashValue
]

{ #category : 'accessing' }
CTPriorityQueue >> includes: anObject [
    "Delegate the search to the underlying collection."
    ^ elements includes: anObject
]

{ #category : 'initialization' }
CTPriorityQueue >> initialize [
    super initialize.
    elements := OrderedCollection new.
    sortBlock := [ :a :b | a < b ]. "min heap by default"
]

{ #category : 'initialization' }
CTPriorityQueue >> initialize: anInteger [
    super initialize.
    elements := OrderedCollection new: anInteger.
    sortBlock := [ :a :b | a < b ].
]

{ #category : 'accessing' }
CTPriorityQueue >> isEmpty [
    ^ elements isEmpty
]

{ #category : 'accessing' }
CTPriorityQueue >> isNotEmpty [
    ^ self isEmpty not
]

{ #category : 'copying' }
CTPriorityQueue >> postCopy [
    super postCopy.
    elements := elements copy.
]

{ #category : 'add/remove' }
CTPriorityQueue >> removeAll [
    "Remove all elements from the priority queue."
    elements removeAll
]

{ #category : 'add/remove' }
CTPriorityQueue >> removeFirst [
    | firstElement |
    self isEmpty ifTrue: [ self error: 'Priority queue is empty' ].
    
    firstElement := elements first.
    elements size = 1 ifTrue: [ 
        elements removeLast.
        ^ firstElement 
    ].
    
    elements at: 1 put: elements removeLast.
    self sinkDown: 1.
    
    ^ firstElement
]

{ #category : 'private' }
CTPriorityQueue >> sinkDown: initialIndex [
    | currentIndex left right target queueSize |
    currentIndex := initialIndex.
    queueSize := elements size.
    
    [ true ] whileTrue: [
        left := currentIndex * 2.
        right := left + 1.
        target := currentIndex.
        
        (left <= queueSize and: [ sortBlock value: (elements at: left) value: (elements at: target) ])
            ifTrue: [ target := left ].
            
        (right <= queueSize and: [ sortBlock value: (elements at: right) value: (elements at: target) ])
            ifTrue: [ target := right ].
            
        target = currentIndex 
            ifTrue: [ ^ self ]
            ifFalse: [
                elements swap: currentIndex with: target.
                currentIndex := target
            ]
    ]
]

{ #category : 'accessing' }
CTPriorityQueue >> size [
    ^ elements size
]

{ #category : 'accessing' }
CTPriorityQueue >> sortBlock: aBlock [
    self isNotEmpty ifTrue: [ 
        self error: 'Cannot change sortBlock after elements have been added. The queue must be empty.' ].
        
    sortBlock := aBlock
]
