"
I am a k-d tree built in one pass from a fixed set of points, imported from PolyMath (`PMKDTree` in `Math-KDTree`). `withAll:` sorts the points on one coordinate, keeps the median point in the node and builds the two halves the same way on the next coordinate, so I am always balanced. `nnSearch:i:` answers the nearest point when i is 1, otherwise the i nearest points, nearest first.

## Examples

```
CTBalancedKDTree exampleNearestNeighbours
```

## Design Rationale

- I am the static alternative to `CTKDTree`, the dynamic k-d tree of this package. `CTKDTree` grows with `add:`, offers `includes:` and a collection-like API, but its shape depends on the insertion order. I am built once with `withAll:`, so searches always stay in O(log N), but I have no `add:`: to change the points, build a new tree. Use me for a fixed set of points that is searched many times; use `CTKDTree` for a set that changes over time.
- There is no separate node class: each node is itself a `CTBalancedKDTree` (its point, its splitting coordinate, its two subtrees), and the root node is the tree.
- A search collects candidates in a `CTNNStore` of size i, which keeps the i best squared distances seen so far and lets the search skip the subtrees farther away than the worst of them.
- `CTIndexedKDTree` reuses the same tree to answer the indices of the neighbours instead of the neighbours.

## Usage

- My clients create me with `withAll:` and then send me `nnSearch:i:`. Searches do not modify me, so a tree can be shared once it is built.
- The query point is converted with `asFloatArray`; the answered points are the stored collections.

## Invariants and Assumptions

- `withAll:` expects a non-empty collection of non-empty collections of numbers, all with the same number of coordinates.

"
Class {
	#name : 'CTBalancedKDTree',
	#superclass : 'Object',
	#instVars : [
		'left',
		'right',
		'dim',
		'value'
	],
	#category : 'Containers-KDTree',
	#package : 'Containers-KDTree'
}

{ #category : 'examples' }
CTBalancedKDTree class >> exampleNearestNeighbours [
	"The two neighbours of (9, 2) in instanceSixPoints: the points #(8 1) and #(7 2) for a CTBalancedKDTree, their indices and squared distances #(#(5 2.0) #(6 4.0)) for a CTIndexedKDTree."

	<example>
	^ (self instanceSixPoints nnSearch: #( 9 2 ) i: 2) inspect

]

{ #category : 'instances' }
CTBalancedKDTree class >> instanceSixPoints [
	"A tree built from six 2D points."

	<sampleInstance>
	^ self withAll: #( #( 2 3 ) #( 5 4 ) #( 9 6 ) #( 4 7 ) #( 8 1 ) #( 7 2 ) )

]

{ #category : 'instance creation' }
CTBalancedKDTree class >> withAll: aCollectionOfCollections [
"make a KDTree from a Collection of SequenceableCollections ,which is a Collection of points in a n-dimensional space"
(aCollectionOfCollections allSatisfy: [:c|c isCollection ])ifFalse: 			"isSequenceable does not work here in a simple way"
	[self error: 'KDTree withAll: expects a collection of collections'].
aCollectionOfCollections first ifEmpty: [self error: 'KDTree withAll: error'  ].
^self new addData: aCollectionOfCollections asOrderedCollection at:1.
]

{ #category : 'private' }
CTBalancedKDTree >> add: aDistance to: aNNStore [
aNNStore add: (Array with: aDistance with: value)
]

{ #category : 'initialize' }
CTBalancedKDTree >> addData: aSequenceableCollection at: dimension [
|sorted cut nextDimension|
dim :=dimension .
aSequenceableCollection size =1 ifTrue: [value :=aSequenceableCollection first . self adjustValue . ^self ].
sorted :=self sort: aSequenceableCollection .
cut :=sorted size + 1// 2.
value :=sorted at: cut .
self adjustValue .
nextDimension :=dimension  \\(value size) +1.
cut >1 ifTrue: [left :=self class new addData: (sorted copyFrom: 1 to: cut -1 )  at: nextDimension].
right :=self class new addData: (sorted copyFrom: cut +1 to: sorted size)  at: nextDimension
]

{ #category : 'private' }
CTBalancedKDTree >> adjustValue [
	"necessary for IndexedKDTree "
]

{ #category : 'accessing' }
CTBalancedKDTree >> farChild: aVector [
^((value at: dim) < (aVector at: dim)) ifTrue: [left ] ifFalse:   [right ]
]

{ #category : 'accessing' }
CTBalancedKDTree >> nearChild: aVector [
^((value at: dim) < (aVector at: dim)) ifTrue: [right ] ifFalse:   [left ]
]

{ #category : 'evaluating' }
CTBalancedKDTree >> nnSearch: aSequenceableCollection i: anInt [
"search for i nearest neighbours of vector aSequenceableCollection and return the vectors "
|n|
n :=CTNNStore new: anInt .
self nnSearch: aSequenceableCollection asFloatArray near: n .
n :=n data .
^anInt =1 ifTrue: [n first ] ifFalse:   [n]
]

{ #category : 'private' }
CTBalancedKDTree >> nnSearch: aSequenceableCollection near: aNNStore [
	| dist |
	(self nearChild: aSequenceableCollection)
		ifNotNil: [ :c | c nnSearch: aSequenceableCollection near: aNNStore ].
	aNNStore maxDistance
		< ((dist := (value at: dim) - (aSequenceableCollection at: dim)) * dist)
		ifTrue: [ ^ self ].
	dist := ((dist := aSequenceableCollection - value) * dist) sum.
	self add: dist to: aNNStore.
	(self farChild: aSequenceableCollection)
		ifNotNil: [ :c | c nnSearch: aSequenceableCollection near: aNNStore ]
]

{ #category : 'printing' }
CTBalancedKDTree >> printOn: aStream [
      super printOn: aStream .
	aStream nextPutAll:  ' (dim: ';
	 print: dim ;
	 nextPutAll:  ' value: ';
	 print: value ;
	 nextPutAll: ' left: ';
	 print: left ;
	 nextPutAll: ' right: ';
	 print: right ;
	 nextPut: $)
]

{ #category : 'private' }
CTBalancedKDTree >> sort: aSequenceableCollection [
^ aSequenceableCollection sort:  [:a :b| (a  at: dim) < (b at: dim)]
]
