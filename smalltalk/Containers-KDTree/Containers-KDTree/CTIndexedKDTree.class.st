"
I am a `CTBalancedKDTree` whose searches answer the positions of the nearest points in the collection given to `withAll:` instead of the points themselves. This is useful when the points describe records stored elsewhere, such as the rows of a table. `nnSearch: aPoint i: 1` answers the index of the nearest point; with i greater than 1, `nnSearch:i:` answers pairs `{ index. squaredDistance }`, nearest first.

See `CTBalancedKDTree` for how the tree is built and searched, and how it differs from `CTKDTree`.

## Examples

```
CTIndexedKDTree exampleNearestNeighbours
```

## Implementation Notes

- `withAll:` wraps each point with its index (`{ index. point }`), and `adjustValue` splits that pair again in each node.

"
Class {
	#name : 'CTIndexedKDTree',
	#superclass : 'CTBalancedKDTree',
	#instVars : [
		'index'
	],
	#category : 'Containers-KDTree',
	#package : 'Containers-KDTree'
}

{ #category : 'instance creation' }
CTIndexedKDTree class >> withAll: aCollectionOfCollections [
"make a KDTree from a SequenceableCollection of SequenceableCollections ,which is an ordered Collection of points in a n-dimensional space. the nearest neighbour search then returns the indices of the neighbours"
^super withAll: (aCollectionOfCollections withIndexCollect: [:v :i| Array with: i with: v ]).
]

{ #category : 'private' }
CTIndexedKDTree >> add: aDistance to: aNNStore [
aNNStore add: (Array with: aDistance with: (Array with: index with: value))
]

{ #category : 'private' }
CTIndexedKDTree >> adjustValue [

index :=value first.
value :=value at: 2
]

{ #category : 'evaluating' }
CTIndexedKDTree >> nnSearch: aSequenceableCollection i: anInt [
"search for i nearest neighbours of vector aSequenceableCollection and return the indices; and squared distances (if i>1, at second position)"
|n|
n :=CTNNStore new: anInt .
self nnSearch: aSequenceableCollection asFloatArray near: n .
^anInt =1 ifTrue: [n data first first ] ifFalse: [n completeData collect: [:i | Array with: (i at:2) first with: i first]  ]
]

{ #category : 'private' }
CTIndexedKDTree >> sort: aSequenceableCollection [
^ aSequenceableCollection sort:  [:a :b| ((a at: 2)  at: dim) < ((b at: 2) at: dim)]
]
