"
`CTStupidNN` is a naive nearest neighbour search. `CTBalancedKDTree` is much faster though, if you have to do several searches. `CTStupidNN` exists only for the `CTBalancedKDTreeTest`s (and as an example, how simple it is to subclass `CTNNStore`).
"
Class {
	#name : 'CTStupidNN',
	#superclass : 'CTNNStore',
	#type : 'variable',
	#category : 'Containers-KDTree',
	#package : 'Containers-KDTree'
}

{ #category : 'evaluating' }
CTStupidNN >> nnSearch: aCollection i:anInt [
"search for i nearest neighbours of vector aCollection "
|d|
self sortFor: aCollection asFloatArray.
d :=self data .
anInt =1 ifTrue:[^d first ].
^d size >anInt ifTrue: [d copyFrom: 1 to: anInt]ifFalse: [d]
]

{ #category : 'sorting' }
CTStupidNN >> sortFor: aCollection [
"sort nearest neighbours of aCollection "
|i|
self do:[:e| i :=aCollection -(e at:2) . e at: 1 put: (i*i)sum ];
	sort
]
